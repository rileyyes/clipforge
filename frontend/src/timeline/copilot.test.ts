// Phase 24: the copilot understands requests, does real edits on a copy, and reports true numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { afterCuts, beforeCuts, notices, parseLength, pinMark, pinnedAt, planFor, runPlan, silences, SUGGESTIONS, type EditDoc, type Services, type Step } from "./copilot";
import { addMedia, addTitle, timelineDuration } from "./ops";
import { addIntroCard } from "./imageov";
import type { MediaAsset, Timeline } from "./types";

const id = (n: number) => n.toString(16).padStart(32, "0");
const media = (n: number, duration = 60, over: any = {}): MediaAsset => ({ id: id(n), original_name: `m${n}.mp4`, duration, has_video: true, has_audio: true, kind: "video", width: 1920, height: 1080, fps: 30, ...over }) as MediaAsset;
const track = (n: number, kind: "video" | "audio", name: string, role?: string) => ({ id: id(n), kind, name, muted: false, hidden: false, locked: false, clips: [], ...(role ? { role } : {}) }) as any;
const M = media(77);
const doc = (): EditDoc => {
  const tl: Timeline = { tracks: [track(10, "video", "V1"), track(11, "video", "V2"), track(12, "audio", "A1", "dialogue"), track(13, "audio", "A2", "music")] };
  return { timeline: addMedia(tl, M, 0).timeline!, effects: [], captions: { enabled: false, style: "bold_pop", position: "bottom", size: 0.07, color: "#ffffff", highlight: "#ffde00", max_words: 4, uppercase: true } as any,
    audio: { normalize: true, target_lufs: -14, noise_reduction: "off", enhance_voice: false, ducking: "medium" } };
};
const TALK: [number, number][] = [[2, 10], [13, 20], [20.3, 30], [36, 50]];
const W = (text: string, start: number) => ({ text, start, end: start + 0.3 });
const sv = (over: Partial<Services> = {}): Services => ({
  talk: async () => TALK, words: async () => ({ [M.id]: [W("um", 3), W("hello", 3.5), W("there.", 4)] }),
  transcribe: async () => { throw new Error("Speech-to-text isn't installed."); },
  highlights: async () => ({ moments: [{ start: 10, end: 15, score: 80, why: ["big reaction"] }, { start: 40, end: 50, score: 100, why: ["laughter"] }], note: null }),
  scenes: async () => [12, 40], color: async () => ({ [M.id]: { changed: true, color: { brightness: 0.1, contrast: 1, saturation: 1, gamma: 1, temperature: 0 } as any } }),
  music: async () => media(88, 30, { has_video: false, kind: "audio" }), tracks: async () => [{ id: "late-shift", name: "Late Shift", mood: "Chill", energy: 0.25 }, { id: "level-up", name: "Level Up", mood: "Hype", energy: 1 }], ...over });
const ctx = { playhead: 5, end: 60 };
const ops = (t: string) => planFor(t, ctx).steps.map((s) => s.op);
const close = (a: number, b: number, e = 0.02) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);

test("every suggested request is understood", () => {
  for (const s of SUGGESTIONS) assert.ok(planFor(s, ctx).steps.length, s);
  assert.deepEqual(ops("Remove unnecessary silence."), ["silence"]);
  assert.deepEqual(ops("Find the most exciting moments"), ["moments"]);
  assert.deepEqual(ops("Add animated captions"), ["captions"]);
  assert.deepEqual(ops("Improve audio quality"), ["audio"]);
  assert.deepEqual(ops("Identify scene transitions"), ["scenes"]);
  assert.ok(ops("Make the video more engaging").length >= 4);
});

test("people say things in many ways", () => {
  const one = (t: string) => planFor(t, ctx).steps[0] as any;
  assert.deepEqual(one("Create a 30-second highlight reel"), { op: "highlights", target: 30, kind: "exciting", query: "" });
  assert.equal(one("make a one minute recap").target, 60);
  assert.equal(one("cut it down to 45 seconds").target, 45);
  assert.deepEqual([one("30 second reel about the boss fight").kind, one("30 second reel about the boss fight").query], ["topic", "boss fight"]);
  assert.equal(one("make a funny montage").kind, "funny");
  assert.deepEqual([one("find where I talk about glue").op, one("find where I talk about glue").query], ["moments", "glue"]);
  assert.equal(one("get rid of the dead air").op, "silence");
  assert.equal(one("cut all the pauses").min, 0.45);
  assert.deepEqual(one("remove silence between 0:10 and 0:40").within, [10, 40]);
  assert.equal(one("cut out the umms").op, "fillers");
  assert.equal(one("split at every scene change").split, true);
  assert.equal(one("turn off the captions").on, false);
  assert.equal(one("add some epic music").track, "summit");
  assert.equal(one("it's too dark").op, "color");
  assert.equal(one("clean up the noise in my audio").op, "audio");
  assert.equal(one("add sound effects").op, "sound");
  assert.deepEqual(one("cut 0:10 to 0:20"), { op: "command", line: "cut 0:10 to 0:20" });
  assert.deepEqual(planFor("bake me a cake", ctx), { steps: [], unknown: ["bake me a cake"] });
});

test("several wishes become one ordered plan", () => {
  assert.deepEqual(ops("add captions, remove the silence and fix the colours"), ["silence", "color", "captions"]);
  assert.deepEqual(ops("remove silence and add captions then add chill music"), ["silence", "music", "captions"]);
  const p = planFor("remove silence, bake a cake", ctx);
  assert.deepEqual([p.steps.length, p.unknown], [1, ["bake a cake"]]);
});

test("lengths", () => { assert.deepEqual(["30-second", "a minute", "1:30", "two minutes", "90s", "half a minute", "nothing"].map(parseLength), [30, 60, 90, 120, 90, 30, null]); });

test("silences leave a breath, skip short gaps, and protect cards", () => {
  const tl = doc().timeline;
  const s = silences(tl, { [M.id]: TALK }, 0.7);
  assert.deepEqual(s.map((r) => r.map((x) => +x.toFixed(2))), [[0, 1.84], [10.16, 12.84], [30.16, 35.84], [50.16, 60]]);
  const t2 = addTitle(tl, "big_title", 31).timeline!;            // a title in the quiet part keeps its time
  const d = t2.titles![0].duration;
  assert.ok(silences(t2, { [M.id]: TALK }, 0.7).every(([a, b]) => b <= 31 + 1e-6 || a >= 31 + d - 1e-6));
  assert.deepEqual(silences(tl, { [M.id]: [] }, 0.7), []);
});

test("cut maths is reversible", () => {
  const cuts: [number, number][] = [[0, 2], [10, 13]];
  assert.deepEqual([afterCuts(1, cuts), afterCuts(5, cuts), afterCuts(11, cuts), afterCuts(20, cuts)], [0, 3, 8, 15]);
  for (const t of [3, 7.9, 9, 30]) close(afterCuts(beforeCuts(t, cuts), cuts), t);
});

test("removing silence really shortens the edit by what it says, on a copy", async () => {
  const d = doc(), before = JSON.stringify(d);
  const r = await runPlan([{ op: "silence", min: 0.7 }], d, sv());
  assert.equal(JSON.stringify(d), before);                       // your edit isn't touched
  const o = r.outcomes[0];
  assert.equal(o.status, "done");
  close(r.before - r.after, 1.84 + 2.68 + 5.68 + 9.84);
  close(o.saved!, r.before - r.after);
  assert.equal(o.marks.length, 4);
  close(o.marks[1].t, 10.16 - 1.84);
  assert.deepEqual(o.marks[1].was!.map((x) => +x.toFixed(2)), [10.16, 12.84]);
});

test("two cutting steps: marks land in the right place in both edits", async () => {
  const r = await runPlan([{ op: "highlights", target: 15, kind: "exciting", query: "" }, { op: "command", line: "cut 0:02 to 0:04" }], doc(), sv());
  close(r.after, 13);
  assert.deepEqual(r.outcomes[1].marks[0].was, [12, 14]);          // 0:02 of the reel was 0:12 of the video
  const moments = r.outcomes[0].marks.filter((m) => m.tone === "change");
  assert.deepEqual(moments.map((m) => [m.t, m.end]), [[0, 3], [3, 13]]);
});

test("switching a step off leaves its change out", async () => {
  const steps: Step[] = [{ op: "silence", min: 0.7 }, { op: "audio" }];
  const r = await runPlan(steps, doc(), sv(), { skip: new Set([0]) });
  assert.equal(r.after, 60);
  assert.equal(r.doc.audio.enhance_voice, true);
  assert.equal(r.outcomes[0].summary, "Switched off");
});

test("a step that can't run says why and the others carry on", async () => {
  const r = await runPlan([{ op: "captions", on: true }, { op: "silence", min: 0.7 }], doc(), sv({ words: async () => ({}) }));
  assert.equal(r.outcomes[0].status, "blocked");
  assert.match(r.outcomes[0].summary, /isn't installed/);
  assert.equal(r.outcomes[1].status, "done");
  const f = await runPlan([{ op: "color" }], doc(), sv({ color: async () => { throw new Error("boom"); } }));
  assert.deepEqual([f.outcomes[0].status, f.changed], ["failed", false]);
});

test("captions, colour, music, fillers, scenes and punch-ins change what they should", async () => {
  const c = await runPlan([{ op: "captions", on: true }], doc(), sv());
  assert.deepEqual([c.doc.captions.enabled, c.doc.captions.style], [true, "highlight"]);
  const k = await runPlan([{ op: "color" }], doc(), sv());
  assert.equal(k.doc.timeline.tracks[0].clips[0].color!.brightness, 0.1);
  const m = await runPlan([{ op: "music", track: "level-up" }], doc(), sv());
  const mus = m.doc.timeline.tracks.filter((t) => t.role === "music").flatMap((t) => t.clips);
  assert.ok(mus.length >= 2 && timelineDuration(m.doc.timeline) === 60);     // looped under the whole video
  assert.equal((await runPlan([{ op: "music", track: null }], m.doc, sv())).outcomes[0].status, "nothing");
  const f = await runPlan([{ op: "fillers" }], doc(), sv());
  assert.ok(f.after < 60 && /1 filler word cut/.test(f.outcomes[0].summary));
  const s = await runPlan([{ op: "scenes", split: false }], doc(), sv());
  assert.deepEqual(s.doc.timeline.markers!.map((x) => [x.t, x.label]), [[12, "Scene 2"], [40, "Scene 3"]]);
  assert.equal((await runPlan([{ op: "scenes", split: true }], doc(), sv())).doc.timeline.tracks[0].clips.length, 3);
  const p = await runPlan([{ op: "punch", pace: "lively" }], doc(), sv());
  assert.ok(p.doc.effects.length >= 10 && p.outcomes[0].marks.length === p.doc.effects.length);
});

test("empty timeline and nothing to do are said plainly", async () => {
  const empty = { ...doc(), timeline: { tracks: [track(10, "video", "V1"), track(12, "audio", "A1")] } as Timeline };
  assert.match((await runPlan([{ op: "silence", min: 0.7 }], empty, sv())).outcomes[0].summary, /empty/);
  const r = await runPlan([{ op: "silence", min: 0.7 }], doc(), sv({ talk: async () => [[0, 60]] }));
  assert.deepEqual([r.outcomes[0].status, r.changed], ["nothing", false]);
});

test("it notices real problems, and a mark stays with its moment", async () => {
  const n = notices(doc(), { [M.id]: TALK }, false);
  assert.ok(n.some((x) => x.id === "silence" && /4 pauses/.test(x.text)) && n.length <= 4);
  for (const x of n) assert.ok(planFor(x.ask, ctx).steps.length, x.ask);
  const tl = doc().timeline, p = pinMark(tl, { t: 20, tone: "add", label: "x" })!;
  close(pinnedAt(tl, p)!, 20);
  const later = addIntroCard(tl, id(5), 0, { duration: 3 }).timeline!;
  close(pinnedAt(later, p)!, 23);
});

test("zooming in on the best or funny moments puts the zooms there, not just anywhere", async () => {
  const c = { playhead: 0, end: 60 };
  assert.deepEqual(planFor("zoom in on the funny moments", c).steps, [{ op: "punch", pace: "lively", at: "funny" }]);
  assert.deepEqual(planFor("cut the long pauses and add captions, then zoom in on the best moments", c).steps.map((s) => s.op), ["silence", "punch", "captions"]);
  assert.deepEqual(planFor("add a few zooms", c).steps, [{ op: "punch", pace: "relaxed" }]);
});
