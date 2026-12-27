// Phase 24: the copilot. A request in plain words becomes a plan of steps; every step runs one of
// the editor's own operations on a copy of the edit and says what it did, with numbers. Nothing
// touches your project until you keep the result, and keeping it is one undo step.
//
// The parser is rules, so it works offline and does the same thing every time. When it doesn't
// understand, the free local AI (if it's running) may rewrite the request into these same steps.
import { editWords, findCleanups, rangeForWords, type Word } from "./cleanup";
import { parseCommand, parseTime, runCommand } from "./commands";
import { anchorAt, newEffectAt } from "./effects";
import {
  addMarker, addMusic, cutRanges, musicItems, MUSIC_DEFAULTS, smoothJumpCuts, splitAt, timelineDuration, updateMarker, videoEnd,
  type JumpCutMode, type OpResult,
} from "./ops";
import { keepOnly, trackTalk } from "./phase18";
import { PACE_GAP, punchIns, slowStretches, soundDesign, type Pace } from "./phase19";
import { applyAutoColor } from "./phase21";
import type { AudioSettings, CaptionSettings, ColorAdjust, Effect, MediaAsset, Timeline } from "./types";

export interface EditDoc { timeline: Timeline; effects: Effect[]; captions: CaptionSettings; audio: AudioSettings }
export interface MomentHit { start: number; end: number; score: number; why: string[] }

export type Step =
  | { op: "silence"; min: number; within?: [number, number] }
  | { op: "fillers" }
  | { op: "highlights"; target: number; kind: "exciting" | "funny" | "topic"; query: string }
  | { op: "moments"; kind: "exciting" | "funny" | "topic"; query: string }
  | { op: "scenes"; split: boolean }
  | { op: "captions"; on: boolean }
  | { op: "audio" }
  | { op: "color" }
  | { op: "punch"; pace: Pace; at?: "exciting" | "funny" }
  | { op: "sound" }
  | { op: "music"; track: string | null }
  | { op: "smooth"; mode: JumpCutMode }
  | { op: "command"; line: string };

/** What a step needs from the rest of the app. `report` shows progress on the step's card. */
export type Report = (progress: number | null, text: string) => void;
export interface Services {
  talk(mediaId: string): Promise<[number, number][]>;
  words(): Promise<Record<string, Word[]>>;
  /** transcribe what's missing; throws a plain-language reason when it can't */
  transcribe(report: Report): Promise<Record<string, Word[]>>;
  highlights(tl: Timeline, q: { target: number; kind: string; query: string }, report: Report): Promise<{ moments: MomentHit[]; note: string | null; needs?: string }>;
  scenes(tl: Timeline, report: Report): Promise<number[]>;
  color(mediaIds: string[]): Promise<Record<string, { color: ColorAdjust; changed: boolean }>>;
  /** put a built-in track into the project's media */
  music(track: string): Promise<MediaAsset>;
  tracks(): Promise<{ id: string; name: string; mood: string; energy: number }[]>;
}

export type Tone = "cut" | "add" | "change";
/** A place on the timeline a step changed. Times are in the finished edit; `cut` marks also keep
 *  the stretch that was removed, in the edit you started from. */
export interface Mark { t: number; end?: number; tone: Tone; label: string; was?: [number, number] }
export interface Outcome {
  step: Step; status: "done" | "nothing" | "blocked" | "failed";
  summary: string;           // what it did, with numbers
  why: string;               // why it helps
  saved?: number;            // seconds removed
  caution?: string;
  marks: Mark[];
}
export interface PlanResult { doc: EditDoc; outcomes: Outcome[]; before: number; after: number; changed: boolean; seek?: number }

export const STEP_NAME: Record<Step["op"], string> = {
  silence: "Remove silence", fillers: "Remove filler words", highlights: "Highlight reel", moments: "Find the best moments", scenes: "Find scene changes",
  captions: "Animated captions", audio: "Improve the sound", color: "Fix the colour", punch: "Add punch-ins", sound: "Sound effects", music: "Background music",
  smooth: "Smooth the jump cuts", command: "Edit",
};
export const STEP_ICON: Record<Step["op"], string> = {
  silence: "scissors", fillers: "script", highlights: "film", moments: "marker", scenes: "scene", captions: "text", audio: "vol", color: "sun", punch: "zoomin",
  sound: "wand", music: "music", smooth: "link", command: "pencil",
};

// ---------------------------------------------------------------- understanding a request
const NUM: Record<string, number> = { one: 1, two: 2, three: 3, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, sixty: 60, ninety: 90, a: 1, an: 1, half: 0.5 };
/** "30-second", "1 minute", "1:30", "two minutes" -> seconds */
export function parseLength(s: string): number | null {
  let m = s.match(/\b(\d+):(\d{2})\b/);
  if (m) return +m[1] * 60 + +m[2];
  m = s.match(/\b(\d+(?:\.\d+)?|one|two|three|five|ten|fifteen|twenty|thirty|forty|sixty|ninety|half an?|an?)[\s-]*(s|secs?|seconds?|m|mins?|minutes?|hours?)\b/);
  if (!m) return null;
  const n = m[1].startsWith("half") ? 0.5 : NUM[m[1]] ?? +m[1];
  return n * (m[2].startsWith("h") ? 3600 : m[2].startsWith("m") ? 60 : 1);
}

function topicOf(s: string): string {
  const m = s.match(/\b(?:about|mention(?:s|ing)?|where (?:i|we|he|she|they) (?:talks?|say|says|mentions?)(?: about)?|talking about|with the words?|featuring)\s+(.+?)(?:\s+(?:in|into|to|for|from)\s+(?:a|an|the)?\s*\d.*)?$/);
  return (m?.[1] ?? "").replace(/^(the|a|an|my|our)\s+/, "").replace(/["“”'.!?]+/g, "").trim();
}

const within = (s: string, end: number): [number, number] | undefined => {
  const m = s.match(/\b(?:from|between)\s+([\d:.]+\w*|the start|start)\s+(?:to|and|until)\s+([\d:.]+\w*|the end|end)\b/);
  if (!m) return undefined;
  const a = parseTime(m[1], { playhead: 0, end }), b = parseTime(m[2], { playhead: 0, end });
  return a !== null && b !== null && b > a ? [a, b] : undefined;
};

/** One wish -> steps, or null when it isn't understood. */
export function understand(raw: string, ctx: { playhead: number; end: number }): Step[] | null {
  const s = raw.trim().toLowerCase().replace(/[.!?]+$/, "").replace(/\s+/g, " ").replace(/^(?:please|can you|could you|i want to|i'd like to|help me|let's|go ahead and)\s+/, "");
  if (!s) return null;
  if (!("error" in parseCommand(raw, ctx))) return [{ op: "command", line: raw.trim() }];
  const has = (re: RegExp) => re.test(s);
  const out: Step[] = [];
  const kind = has(/\b(funn(y|iest)|laugh\w*|hilarious|jokes?|comedy)\b/) ? "funny" as const : "exciting" as const;
  const topic = topicOf(s);
  const len = parseLength(s);
  const reel = has(/\b(highlights?|reel|montage|recap|best (?:bits|parts|of)|trailer|teaser|supercut|compilation)\b/) || (len !== null && has(/\b(make|create|cut|shorten|trim|turn|condense|summari[sz]e|get|bring|keep)\b/) && has(/\b(short|shorter|down|into|version|clip|to)\b/));
  const find = has(/\b(find|show|where|mark|identify|locate|spot|detect|list|search)\b/);

  if (has(/\b(more engaging|engaging|more interesting|less boring|more exciting|more fun|spice|punch(?:y|ier) (?:it|the video)?|make it better|improve (?:the |my |this )?(?:video|edit|pacing)|liven|snappier|hold attention|retention)\b/) && !reel)
    return [{ op: "fillers" }, { op: "silence", min: 0.7 }, { op: "smooth", mode: "punch" }, { op: "punch", pace: "lively" }, { op: "sound" }, { op: "captions", on: true }];
  if (has(/\b(auto ?edit|edit (?:it|this|the video|everything) for me|clean (?:it |this |the video |everything )?up|tidy|polish|finish (?:it|this|the video))\b/) && !has(/\b(audio|sound|noise|voice|colou?rs?|captions?|silences?|pauses?|music)\b/))
    return [{ op: "fillers" }, { op: "silence", min: 0.7 }, { op: "smooth", mode: "punch" }, { op: "color" }, { op: "audio" }, { op: "captions", on: true }];

  if (reel && !(find && has(/\bmoments?\b/) && len === null)) {
    out.push({ op: "highlights", target: Math.max(3, Math.min(3600, len ?? 30)), kind: topic ? "topic" : kind, query: topic });
  } else if ((find && has(/\b(moments?|parts?|bits?|clips?|scenes? where|exciting|funny|best|laugh\w*|highlights?)\b/) && !has(/\bscene (?:changes?|transitions?|cuts?)\b/)) || (topic && find)) {
    out.push({ op: "moments", kind: topic ? "topic" : kind, query: topic });
  }
  if (has(/\b(silen(?:ce|t|ces)|pauses?|dead ?(?:air|space)|gaps?|quiet (?:parts?|bits?))\b/) && has(/\b(remov\w*|cut|trim|delete|get rid|take out|shorten|tighten|clean|unnecessary|no|strip|drop)\b/))
    out.push({ op: "silence", min: has(/\b(all|every|aggressive\w*|tight\w*)\b/) ? 0.45 : has(/\b(long|big|only)\b/) ? 1.5 : 0.7, within: within(s, ctx.end) });
  if (has(/\b(filler(?: words?)?|u+m+s?|u+h+s?|retakes?|repeated (?:takes|sentences|lines)|stutters?|mistakes)\b/)) out.push({ op: "fillers" });
  if (has(/\bscene(?:s| changes?| transitions?| cuts?)?\b|\bshot changes?\b/) && (find || has(/\b(split|cut|separate|transitions?|changes?)\b/)) && !out.some((x) => x.op === "moments" || x.op === "highlights"))
    out.push({ op: "scenes", split: has(/\b(split|cut|separate|break)\b/) });
  if (has(/\b(captions?|subtitles?|subs)\b/)) out.push({ op: "captions", on: !has(/\b(remove|turn off|no|without|hide|delete|disable)\b/) });
  if (has(/\b(audio|sound|voice|noise|mic|volume|loudness)\b/) && has(/\b(improve|clean|fix|enhance|better|clearer|noise|hiss|hum|even out|normali[sz]e|level|balance|quality|studio)\b/) && !has(/\bsound (?:effects?|design)\b/))
    out.push({ op: "audio" });
  if (has(/\b(colou?rs?|exposure|white balance|too dark|too bright|brighten|grade|grading|lighting)\b/)) out.push({ op: "color" });
  if (has(/\b(zooms?|punch[- ]?ins?|zoom[- ]?ins?|camera (?:moves?|movement))\b/)) out.push({ op: "punch", pace: has(/\b(lots|many|fast|more)\b/) ? "fast" : has(/\b(few|subtle|gentle|some)\b/) ? "relaxed" : "lively",
    ...(has(/\b(best|funn\w*|exciting|laugh\w*|highlights?|big|key|important) ?(?:moments?|parts?|bits?|reactions?|laughs?)?\b/) ? { at: kind } : {}) });
  if (has(/\b(sound (?:effects?|design)|sfx|whooshe?s?)\b/)) out.push({ op: "sound" });
  if (has(/\b(music|soundtrack|song|background track|beat)\b/) && !has(/\b(remove|mute|delete|turn (?:off|down)|quieter|louder)\b/)) {
    const mood = [["epic", "summit"], ["chill", "late-shift"], ["lo-?fi", "late-shift"], ["relax\\w*", "late-shift"], ["calm", "soft-focus"], ["sad|slow|soft", "soft-focus"], ["upbeat|happy", "front-row"],
      ["fun|funny|silly|comedy", "banana-peel"], ["hype|energetic|intense|gaming|fast", "level-up"], ["retro|arcade|8-?bit", "side-quest"], ["horror|scary|spooky|tense|suspense\\w*|mystery", "long-shadow"],
      ["synthwave|cool|night|80s", "night-drive"], ["acoustic|warm|travel|vlog", "open-road"]].find(([re]) => new RegExp(`\\b(?:${re})\\b`).test(s));
    out.push({ op: "music", track: mood?.[1] ?? null });
  }
  if (has(/\bjump cuts?\b/)) out.push({ op: "smooth", mode: has(/\bwhip\b/) ? "whip" : has(/\bblend|dissolve|crossfade\b/) ? "blend" : "punch" });
  return out.length ? out : null;
}

const ORDER: Step["op"][] = ["command", "highlights", "fillers", "silence", "scenes", "moments", "smooth", "punch", "color", "audio", "music", "sound", "captions"];

/** A whole request (maybe several wishes) -> an ordered plan, and the parts not understood. */
export function planFor(text: string, ctx: { playhead: number; end: number }): { steps: Step[]; unknown: string[] } {
  const whole = understand(text, ctx);
  const parts = text.split(/\n|;|\bthen\b|,\s*(?:and\s+)?|\band\b(?=\s+(?:add|remove|cut|make|fix|improve|find|put|create|clean|delete|mark|split|colou?r|smooth|turn|trim|give|the\s+(?:sound|audio|colou?r)))/i).map((x) => x.trim()).filter(Boolean);
  const steps: Step[] = [], unknown: string[] = [];
  if (parts.length <= 1) return whole ? { steps: whole, unknown } : { steps, unknown: [text.trim()] };
  for (const p of parts) {
    const u = understand(p, ctx);
    if (u) steps.push(...u); else unknown.push(p);
  }
  if (!steps.length && whole) return { steps: whole, unknown: [] };
  const seen = new Set<string>();
  const one = steps.filter((x) => { const k = x.op === "command" ? x.op + x.line : x.op; if (seen.has(k)) return false; seen.add(k); return true; });
  return { steps: one.map((x, i) => ({ x, i })).sort((a, b) => ORDER.indexOf(a.x.op) - ORDER.indexOf(b.x.op) || a.i - b.i).map((q) => q.x), unknown };
}

// ---------------------------------------------------------------- doing it
const fmt = (t: number) => { const s = Math.max(0, t); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`; };
export const fmtLen = (s: number) => (s < 60 ? `${s < 10 ? s.toFixed(1) : Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

function tidy(ranges: [number, number][], D: number, min = 0.02): [number, number][] {
  const out: [number, number][] = [];
  for (const [a0, b0] of ranges.map(([a, b]) => [Math.max(0, a), Math.min(D, b)] as [number, number]).filter(([a, b]) => b - a >= min).sort((x, y) => x[0] - y[0])) {
    const l = out[out.length - 1];
    if (l && a0 <= l[1] + 0.02) l[1] = Math.max(l[1], b0); else out.push([a0, b0]);
  }
  return out;
}
/** Where time t ends up once these stretches are cut out. */
export const afterCuts = (t: number, cuts: [number, number][]) => t - cuts.reduce((s, [a, b]) => s + Math.max(0, Math.min(t, b) - a), 0);
/** The moment in the uncut edit that is now at t. */
export const beforeCuts = (t: number, cuts: [number, number][]) => { let x = t; for (const [a, b] of cuts) { if (a <= x + 1e-9) x += b - a; else break; } return x; };

/** Stretches where nobody talks for at least `min` seconds, leaving a natural breath either side. */
export function silences(tl: Timeline, talk: Record<string, [number, number][]>, min: number, keep = 0.16, only?: [number, number]): [number, number][] {
  const D = videoEnd(tl) || timelineDuration(tl);
  const heard = tidy(tl.tracks.filter((t) => t.kind === "audio" && !t.muted && t.role !== "music").flatMap((t) => trackTalk(t, talk)), D);
  if (!heard.length) return [];
  // cards, charts and other short titles are there on purpose: their silence stays
  const safe = [...(tl.overlays ?? []).filter((o) => o.backdrop || o.sound).map((o) => [o.start, o.start + o.duration] as [number, number]),
    ...(tl.titles ?? []).filter((t) => t.duration <= 15).map((t) => [t.start, t.start + t.duration] as [number, number])];
  const out: [number, number][] = [];
  let pos = 0;
  for (const [a, b] of [...heard, [D, D] as [number, number]]) {
    if (a - pos >= min) out.push([pos === 0 ? 0 : pos + keep, a >= D ? D : a - keep]);
    pos = Math.max(pos, b);
  }
  const free: [number, number][] = [];
  for (const [a, b] of out) {
    let from = a;
    for (const [x, y] of tidy(safe, D)) if (y > from && x < b) { if (x - from > 0.3) free.push([from, x]); from = Math.max(from, y); }
    if (b - from > 0.25) free.push([from, b]);
  }
  return tidy(only ? free.map(([a, b]) => [Math.max(a, only[0]), Math.min(b, only[1])] as [number, number]) : free, D, 0.2);
}

const mediaOf = (tl: Timeline, kind: "audio" | "video") => [...new Set(tl.tracks.filter((t) => t.kind === kind && t.role !== "music" && !t.muted && !t.hidden).flatMap((t) => t.clips.map((c) => c.media_id)))];

interface Ran { doc?: EditDoc; out: Omit<Outcome, "step">; cuts?: [number, number][]; seek?: number }
const nothing = (summary: string, why = ""): Ran => ({ out: { status: "nothing", summary, why, marks: [] } });
const blocked = (summary: string, why = ""): Ran => ({ out: { status: "blocked", summary, why, marks: [] } });

function doCut(doc: EditDoc, r: OpResult, cuts: [number, number][], label: (d: number) => string, summary: string, why: string, caution?: string): Ran {
  if (r.error !== undefined) return blocked(r.error);
  const saved = timelineDuration(doc.timeline) - timelineDuration(r.timeline);
  return { doc: { ...doc, timeline: r.timeline }, cuts, out: { status: "done", summary, why, saved, caution,
    marks: cuts.map(([a, b]) => ({ t: afterCuts(a, cuts), tone: "cut" as const, label: label(b - a), was: [a, b] as [number, number] })) } };
}

async function runStep(step: Step, doc: EditDoc, sv: Services, report: Report, ctx: { playhead: number; selection: string[] }): Promise<Ran> {
  const tl = doc.timeline, D = timelineDuration(tl);
  if (D <= 0) return blocked("The timeline is empty. Add a video first.");
  switch (step.op) {
    case "silence": {
      const ids = mediaOf(tl, "audio");
      const talk: Record<string, [number, number][]> = {};
      for (let i = 0; i < ids.length; i++) { report(i / ids.length, "Listening for pauses"); talk[ids[i]] = await sv.talk(ids[i]); }
      if (!Object.values(talk).some((x) => x.length)) return nothing("There's no talking in this edit, so there are no pauses to judge.");
      const cuts = silences(tl, talk, step.min, 0.16, step.within);
      if (!cuts.length) return nothing(`No pauses longer than ${step.min} s. It's already tight.`);
      const total = cuts.reduce((s, [a, b]) => s + b - a, 0);
      return doCut(doc, cutRanges(tl, cuts), cuts, (d) => `Pause cut (${d.toFixed(1)} s)`, `${plural(cuts.length, "pause")} cut, ${fmtLen(total)} shorter`,
        "Dead air is where people click away. A short breath is left around every cut so speech still sounds natural.",
        total > D * 0.5 ? "That's more than half the video. If quiet parts matter here (gameplay, scenery), check the preview." : undefined);
    }
    case "fillers": {
      let by = await sv.words();
      if (!mediaOf(tl, "audio").some((m) => by[m]?.length)) {
        try { by = await sv.transcribe(report); } catch (e: any) { return blocked(e.message, "Finding “um” and repeated lines needs a transcript."); }
      }
      const words = editWords(tl, by);
      const found = findCleanups(words);
      if (!found.length) return nothing("No “um”, “uh” or repeated lines found.");
      const cuts = tidy(found.map((c) => rangeForWords(words, c.first, c.last)), D);
      const f = found.filter((c) => c.kind === "filler").length, r = found.length - f;
      return doCut(doc, cutRanges(tl, cuts), cuts, () => "Filler cut", [f && plural(f, "filler word"), r && plural(r, "repeated line")].filter(Boolean).join(" and ") + " cut",
        "You sound more sure of yourself, and nothing you meant to say is lost.");
    }
    case "highlights": {
      if (step.kind === "topic") {
        const by = await sv.words();
        if (!mediaOf(tl, "audio").some((m) => by[m]?.length)) { try { await sv.transcribe(report); } catch (e: any) { return blocked(e.message, "Finding a topic needs the words that were said."); } }
      }
      if (step.target >= D - 0.5) return nothing(`The video is only ${fmtLen(D)} long, so there's nothing to shorten.`);
      report(null, step.kind === "topic" ? `Looking for “${step.query}”` : step.kind === "funny" ? "Listening for laughs and reactions" : "Looking for the liveliest parts");
      const h = await sv.highlights(tl, step, report);
      if (!h.moments.length) return nothing(h.note ?? "Nothing stood out.");
      const keep = h.moments.map((m) => [m.start, m.end] as [number, number]);
      const cuts: [number, number][] = [];
      let pos = 0;
      for (const [a, b] of keep) { if (a > pos + 0.02) cuts.push([pos, a]); pos = Math.max(pos, b); }
      if (D > pos + 0.02) cuts.push([pos, D]);
      const total = keep.reduce((s, [a, b]) => s + b - a, 0);
      const ran = doCut(doc, keepOnly(tl, keep), cuts, (d) => `${fmtLen(d)} left out`, `${plural(keep.length, "moment")} kept, ${fmtLen(total)} in total`,
        step.kind === "topic" ? `Picked where “${step.query}” comes up.` : "Picked by how loud, lively and eventful each part is. Hover a moment on the timeline for its reasons.",
        total < step.target * 0.7 ? `That's shorter than the ${fmtLen(step.target)} you asked for: nothing else came close.` : undefined);
      if (ran.out.status === "done") {
        let at = 0;
        ran.out.marks = [...ran.out.marks, ...h.moments.map((m) => { const t = at; at += m.end - m.start; return { t, end: at, tone: "change" as const, label: m.why.join(", ") }; })];
      }
      return ran;
    }
    case "moments": {
      if (step.kind === "topic") {
        const by = await sv.words();
        if (!mediaOf(tl, "audio").some((m) => by[m]?.length)) { try { await sv.transcribe(report); } catch (e: any) { return blocked(e.message, "Finding a topic needs the words that were said."); } }
      }
      report(null, "Watching and listening");
      const h = await sv.highlights(tl, { ...step, target: Math.max(12, Math.min(120, D * 0.25)) }, report);
      if (!h.moments.length) return nothing(h.note ?? "Nothing stood out.");
      let out = tl;
      const top = [...h.moments].sort((a, b) => b.score - a.score).slice(0, 12).sort((a, b) => a.start - b.start);
      for (const m of top) {
        const r = addMarker(out, m.start, "#e9b44c");
        if (r.error !== undefined || !r.id) continue;
        const name = `${step.kind === "topic" ? step.query : step.kind === "funny" ? "Funny" : "Highlight"}: ${m.why[0] ?? ""}`.replace(/: $/, "").slice(0, 60);
        out = updateMarker(r.timeline, r.id, { label: name }).timeline ?? r.timeline;
      }
      return { doc: { ...doc, timeline: out }, seek: top[0].start, out: { status: "done", summary: `${plural(top.length, "moment")} marked: ${top.slice(0, 4).map((m) => fmt(m.start)).join(", ")}${top.length > 4 ? "…" : ""}`,
        why: "Each one gets a named marker. Click a marker to jump there, or ask for a highlight reel to keep only these.",
        marks: top.map((m) => ({ t: m.start, end: m.end, tone: "add" as const, label: m.why.join(", ") })) } };
    }
    case "scenes": {
      const at = (await sv.scenes(tl, report)).filter((t) => t > 0.1 && t < D - 0.1);
      if (!at.length) return nothing("No scene changes inside your clips: each one is a single continuous shot.");
      if (step.split) {
        let cur = tl, n = 0;
        for (const t of at) {
          const ids = cur.tracks.filter((x) => !x.locked && x.role !== "music").flatMap((x) => x.clips.filter((c) => t > c.start + 0.05 && t < c.start + (c.source_out - c.source_in) / c.speed - 0.05).map((c) => c.id));
          const r = ids.length ? splitAt(cur, ids, t) : null;
          if (r && r.error === undefined) { cur = r.timeline; n++; }
        }
        if (!n) return nothing("Those places are already cut.");
        return { doc: { ...doc, timeline: cur }, out: { status: "done", summary: `Split at ${plural(n, "scene change")}`, why: "Each scene is its own clip now, so you can move, trim or delete it by itself.",
          marks: at.map((t) => ({ t, tone: "change" as const, label: "New scene" })) } };
      }
      let cur = tl, n = 0;
      const have = (tl.markers ?? []).map((m) => m.t);
      for (const t of at.slice(0, 200)) {
        if (have.some((x) => Math.abs(x - t) < 0.2)) continue;
        const r = addMarker(cur, t, "#4cc9f0");
        if (r.error !== undefined || !r.id) break;
        n++;
        cur = updateMarker(r.timeline, r.id, { label: `Scene ${n + 1}` }).timeline ?? r.timeline;
      }
      if (!n) return nothing("Every scene change already has a marker.");
      return { doc: { ...doc, timeline: cur }, out: { status: "done", summary: `${plural(n, "scene change")} marked`, why: "Markers sit on the first frame of each new shot. Say “split at scene changes” to cut there too.",
        marks: at.map((t) => ({ t, tone: "add" as const, label: "New scene" })) } };
    }
    case "captions": {
      if (!step.on) return doc.captions.enabled ? { doc: { ...doc, captions: { ...doc.captions, enabled: false } }, out: { status: "done", summary: "Captions turned off", why: "", marks: [] } } : nothing("Captions are already off.");
      let by = await sv.words();
      if (!mediaOf(tl, "audio").some((m) => by[m]?.length)) {
        try { by = await sv.transcribe(report); } catch (e: any) { return blocked(e.message, "Captions need the words that were said."); }
      }
      const n = editWords(tl, by).length;
      if (!n) return nothing("No words were found in this edit's sound.");
      if (doc.captions.enabled && doc.captions.style === "highlight") return nothing("Animated captions are already on.");
      return { doc: { ...doc, captions: { ...doc.captions, enabled: true, style: "highlight", emphasis: true } }, out: { status: "done", summary: `${n} words captioned, each one lights up as it's said`,
        why: "Many people watch with the sound off. Change the look in Effects, Captions; fix a misheard word in the Script tab.", marks: [] } };
    }
    case "audio": {
      const a = doc.audio, next: AudioSettings = { ...a, normalize: true, target_lufs: -14, enhance_voice: true, noise_reduction: a.noise_reduction === "off" ? "light" : a.noise_reduction,
        ducking: a.ducking === "off" && tl.tracks.some((t) => t.role === "music" && t.clips.length) ? "medium" : a.ducking };
      const did = [!a.normalize && "evened out to YouTube's loudness", a.noise_reduction === "off" && "background noise reduced", !a.enhance_voice && "voices made clearer", next.ducking !== a.ducking && "music dips while you talk"].filter(Boolean) as string[];
      if (!did.length) return nothing("Loudness, noise reduction and voice clean-up are already on.");
      return { doc: { ...doc, audio: next }, out: { status: "done", summary: did.join(", ").replace(/^./, (c) => c.toUpperCase()),
        why: "This is worked out when you export, so the preview sounds the same as before.", marks: [] } };
    }
    case "color": {
      const ids = mediaOf(tl, "video").slice(0, 8);
      if (!ids.length) return nothing("There's no picture to fix.");
      report(null, "Measuring frames from each recording");
      const r = await sv.color(ids);
      const ch = Object.fromEntries(Object.entries(r).filter(([, v]) => v?.changed).map(([k, v]) => [k, v.color]));
      if (!Object.keys(ch).length) return nothing("Exposure and white balance already look right.");
      const done = applyAutoColor(tl, ch);
      if (done.error !== undefined) return blocked(done.error);
      return { doc: { ...doc, timeline: done.timeline }, out: { status: "done", summary: `Exposure and white balance fixed on ${plural(Object.keys(ch).length, "recording")}`,
        why: "Each recording gets the same correction everywhere it's used. Your colour looks stay.", marks: tl.tracks.filter((t) => t.kind === "video").flatMap((t) => t.clips.filter((c) => ch[c.media_id]).map((c) => ({ t: c.start, end: c.start + (c.source_out - c.source_in) / c.speed, tone: "change" as const, label: "Colour fixed" }))) } };
    }
    case "punch": {
      if (step.at) {                                   // "zoom in on the funny moments"
        report(null, step.at === "funny" ? "Listening for laughs and reactions" : "Looking for the liveliest parts");
        const h = await sv.highlights(tl, { target: Math.max(12, Math.min(120, D * 0.25)), kind: step.at, query: "" }, report);
        const top = [...h.moments].sort((a, b) => b.score - a.score).slice(0, 10).sort((a, b) => a.start - b.start);
        const put = top.flatMap((m) => { const e = newEffectAt(tl, m.start + Math.min(0.4, (m.end - m.start) / 4), "zoom", { scale: 1.3, duration: Math.min(2.5, Math.max(0.8, (m.end - m.start) * 0.5)), origin: "auto" }); return e ? [{ m, e }] : []; });
        if (!put.length) return nothing(h.note ?? "Nothing stood out enough to zoom in on.");
        return { doc: { ...doc, effects: [...doc.effects, ...put.map((x) => x.e)] }, seek: put[0].m.start, out: { status: "done", summary: `Zoomed in on ${plural(put.length, "moment")}: ${put.slice(0, 4).map((x) => fmt(x.m.start)).join(", ")}${put.length > 4 ? "…" : ""}`,
          why: "A zoom tells people where to look. Drag one along the Effects row to move it.", marks: put.map((x) => ({ t: x.m.start, tone: "add" as const, label: `Zoom: ${x.m.why.join(", ")}` })) } };
      }
      const slow = slowStretches(tl, doc.effects, step.pace);
      if (!slow.length) return nothing(`Something already changes on screen at least every ${PACE_GAP[step.pace]} s.`);
      const add = slow.flatMap((x) => punchIns(tl, x, step.pace)).slice(0, 400);
      if (!add.length) return nothing("There's no footage in the still parts to zoom into.");
      const effects = [...doc.effects, ...add];
      return { doc: { ...doc, effects }, out: { status: "done", summary: `${plural(add.length, "gentle zoom")} added where the picture sat still`, why: `Nothing on screen changed for more than ${PACE_GAP[step.pace]} s in ${plural(slow.length, "place")}.`,
        marks: slow.flatMap((x) => { const n = Math.max(1, Math.ceil((x.end - x.start) / PACE_GAP[step.pace]) - 1); return Array.from({ length: n }, (_, i) => ({ t: x.start + ((x.end - x.start) * (i + 1)) / (n + 1), tone: "add" as const, label: "Punch-in" })); }) } };
    }
    case "sound": {
      const r = soundDesign(tl, doc.effects);
      if (!r.added) return nothing("There are no transitions, zooms, markers or big titles to put a sound on yet.");
      const mine = r.effects.slice(-r.added);
      return { doc: { ...doc, effects: r.effects }, out: { status: "done", summary: `${plural(r.added, "sound effect")} added`, why: "Quiet whooshes under zooms and transitions, a hit on big titles. The sound mixer sets their level.",
        marks: mine.map((e) => ({ t: whereIs(tl, e), tone: "add" as const, label: `${e.sound} sound` })).filter((m) => m.t >= 0) } };
    }
    case "music": {
      if (musicItems(tl).length) return nothing("There's already music in this video. Change it in the Music tab.");
      let track = step.track;
      const all = await sv.tracks();
      if (!track) {
        // calm or lively, by how often the picture changes
        const rate = tl.tracks.filter((t) => t.kind === "video").reduce((n, t) => n + t.clips.length, 0) / Math.max(1, D / 60);
        const want = Math.min(1, 0.2 + rate / 30);
        track = [...all].sort((a, b) => Math.abs(a.energy - want) - Math.abs(b.energy - want))[0]?.id ?? "late-shift";
      }
      report(null, "Composing the track (first time only)");
      const m = await sv.music(track);
      const talking = mediaOf(tl, "audio").length > 0;
      const r = addMusic(tl, m, 0, videoEnd(tl) || D, { ...MUSIC_DEFAULTS, volume: talking ? 0.22 : 0.7, crossfade: 1 });
      if (r.error !== undefined) return blocked(r.error);
      const info = all.find((x) => x.id === track);
      return { doc: { ...doc, timeline: r.timeline, audio: { ...doc.audio, ducking: doc.audio.ducking === "off" ? "medium" : doc.audio.ducking } }, out: { status: "done",
        summary: `“${info?.name ?? track}”${info ? ` (${info.mood.toLowerCase()})` : ""} under the whole video`, why: "RJClip's own music, free to use on YouTube. It gets quieter while you talk.", marks: [{ t: 0, end: videoEnd(tl) || D, tone: "add", label: "Music" }] } };
    }
    case "smooth": {
      const r = smoothJumpCuts(tl, step.mode);
      if (r.error !== undefined) return blocked(r.error);
      if (!r.count) return nothing("No jump cuts to smooth on V1.");
      return { doc: { ...doc, timeline: r.timeline }, out: { status: "done", summary: `${plural(r.count, "jump cut")} hidden with ${{ punch: "small zooms", blend: "quick blends", whip: "whip pans", off: "plain cuts" }[step.mode]}`,
        why: "Where talking was cut out of one shot, your head would jump. This makes it look deliberate.", marks: [] } };
    }
    case "command": {
      const c = parseCommand(step.line, { playhead: ctx.playhead, end: D });
      if ("error" in c) return blocked(c.error);
      const r = runCommand(c, { ...doc, ...ctx });
      if ("error" in r) return blocked(r.error);
      const next = { ...doc, ...(r.timeline ? { timeline: r.timeline } : {}), ...(r.effects ? { effects: r.effects } : {}), ...(r.audio ? { audio: r.audio } : {}) };
      const cut = c.kind === "cut" ? [[c.from, Math.min(D, c.to)] as [number, number]] : undefined;
      const at = "at" in c ? (c as { at: number }).at : undefined;
      return { doc: r.timeline || r.effects || r.audio ? next : undefined, cuts: cut, seek: r.seek, out: { status: "done", summary: r.message, why: "", saved: cut ? cut[0][1] - cut[0][0] : undefined,
        marks: cut ? [{ t: cut[0][0], tone: "cut", label: "Cut", was: cut[0] }] : at !== undefined && c.kind !== "go" ? [{ t: at, tone: "add", label: r.message }] : [] } };
    }
  }
}

function whereIs(tl: Timeline, e: Effect): number {
  for (const t of tl.tracks) for (const c of t.clips) if (c.media_id === e.media_id && e.source_time >= c.source_in && e.source_time < c.source_out) return c.start + (e.source_time - c.source_in) / c.speed;
  return -1;
}

/** Run a plan on a copy of the edit. `skip`: steps switched off. A step that can't run says why and
 *  the rest carry on. Marks end up in the finished edit's time; what was cut keeps its place in the
 *  edit you started from. */
export async function runPlan(steps: Step[], start: EditDoc, sv: Services, o: {
  skip?: Set<number>; ctx?: { playhead: number; selection: string[] }; onStep?: (i: number, s: { progress: number | null; text: string } | Outcome) => void; cancelled?: () => boolean;
} = {}): Promise<PlanResult> {
  let doc = start, seek: number | undefined;
  const outcomes: Outcome[] = [];
  const done: { cuts: [number, number][] }[] = [];
  for (let i = 0; i < steps.length; i++) {
    if (o.cancelled?.()) throw new Error("cancelled");
    if (o.skip?.has(i)) { outcomes.push({ step: steps[i], status: "nothing", summary: "Switched off", why: "", marks: [] }); continue; }
    const report: Report = (progress, text) => o.onStep?.(i, { progress, text });
    report(null, "Working");
    let ran: Ran;
    try { ran = await runStep(steps[i], doc, sv, report, o.ctx ?? { playhead: 0, selection: [] }); }
    catch (e: any) { ran = { out: { status: "failed", summary: e?.message || "Something went wrong with this step.", why: "", marks: [] } }; }
    if (o.cancelled?.()) throw new Error("cancelled");
    const out: Outcome = { step: steps[i], ...ran.out };
    // where the removed stretches were in the edit you started from
    out.marks = out.marks.map((m) => (m.was ? { ...m, was: m.was.map((t) => done.reduceRight((x, d) => beforeCuts(x, d.cuts), t)) as [number, number] } : m));
    if (ran.cuts?.length) {
      for (const p of outcomes) p.marks = p.marks.map((m) => ({ ...m, t: afterCuts(m.t, ran.cuts!), ...(m.end !== undefined ? { end: afterCuts(m.end, ran.cuts!) } : {}) }))
        .filter((m) => m.end === undefined || m.end - m.t > 0.02);
      done.push({ cuts: ran.cuts });
    }
    if (ran.doc) doc = ran.doc;
    if (ran.seek !== undefined) seek = ran.seek;
    outcomes.push(out);
    o.onStep?.(i, out);
  }
  return { doc, outcomes, before: timelineDuration(start.timeline), after: timelineDuration(doc.timeline), changed: doc !== start, seek };
}

// ---------------------------------------------------------------- what it notices without being asked
export interface Notice { id: string; text: string; ask: string }
/** Things worth pointing out about this edit (cheap checks only). */
export function notices(doc: EditDoc, talk: Record<string, [number, number][]>, hasWords: boolean): Notice[] {
  const tl = doc.timeline, D = timelineDuration(tl);
  if (D < 3) return [];
  const out: Notice[] = [];
  const quiet = silences(tl, talk, 0.7);
  const total = quiet.reduce((s, [a, b]) => s + b - a, 0);
  if (quiet.length >= 2 && total > 2) out.push({ id: "silence", text: `${fmtLen(total)} of silence in ${plural(quiet.length, "pause")}`, ask: "Remove unnecessary silence" });
  const slow = slowStretches(tl, doc.effects, "relaxed");
  if (slow.length && D > 15) out.push({ id: "pace", text: `Nothing changes on screen for ${fmtLen(Math.max(...slow.map((s) => s.end - s.start)))}`, ask: "Add some zooms" });
  if (Object.values(talk).some((x) => x.length) && !doc.captions.enabled) out.push({ id: "captions", text: hasWords ? "Captions are ready to switch on" : "This video has no captions", ask: "Add animated captions" });
  if (Object.values(talk).some((x) => x.length) && (!doc.audio.enhance_voice || doc.audio.noise_reduction === "off")) out.push({ id: "audio", text: "Voices could be cleaner", ask: "Improve audio quality" });
  if (!musicItems(tl).length && D > 20) out.push({ id: "music", text: "No background music", ask: "Add background music" });
  return out.slice(0, 4);
}

/** Pin a mark to the footage under it, so it stays with that moment when you edit on. */
export function pinMark(tl: Timeline, m: Mark): { media_id: string; source_time: number; tone: Tone; label: string } | null {
  const a = anchorAt(tl, Math.max(0, m.t + 0.01), "zoom");
  return a ? { ...a, tone: m.tone, label: m.label } : null;
}
export function pinnedAt(tl: Timeline, p: { media_id: string; source_time: number }): number | null {
  for (const t of tl.tracks) for (const c of t.clips) if (c.media_id === p.media_id && p.source_time >= c.source_in - 1e-6 && p.source_time < c.source_out) return c.start + (p.source_time - c.source_in) / c.speed;
  return null;
}

export const SUGGESTIONS = ["Remove unnecessary silence", "Find the most exciting moments", "Create a 30-second highlight reel", "Add animated captions", "Improve audio quality", "Identify scene transitions", "Make the video more engaging"];
