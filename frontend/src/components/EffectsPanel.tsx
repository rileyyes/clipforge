import React, { useEffect, useMemo, useRef, useState } from "react";
import { picturesChanged } from "../pictures";
import { api, ApiError, effectSoundUrl, fmtTime, library, type BrollSuggestion, type Job, type LibraryItem } from "../api";
import LibraryPanel from "./LibraryPanel";
import { activeEffects, effectTime, moveEffectTo, newEffectAt, parseTime } from "../timeline/effects";
import { COMBOS } from "../timeline/phase18";
import { soundDesign, SOUND_DESIGN } from "../timeline/phase19";
import FontSelect from "./FontSelect";
import type { AudioSettings, CaptionSettings, Effect, EffectKind, Sound, Timeline } from "../timeline/types";
import { Icon, JobRow, useToast } from "./ui";

const H = { "X-RJClip": "1", "Content-Type": "application/json" };
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(data.error || `Request failed (${r.status})`, r.status, data);
  return data;
}

const CENSOR_SOUNDS: Sound[] = ["beep", "boing", "scratch", "honk", "quack", "mute"];
const SFX: Sound[] = ["boom", "pop", "whoosh", "ding", "boing", "airhorn", "scratch", "honk", "quack", "riser", "impact"];
const KIND_LABEL: Record<EffectKind, string> = { censor: "Bleep", zoom: "Zoom", shake: "Shake", flash: "Flash", text: "Pop-up text", sfx: "Sound", image: "Image",
  count: "Step (older project)", bass: "Bass boost" };
const KIND_COLOR: Record<EffectKind, string> = { censor: "#ff5a6a", zoom: "#4cc9f0", shake: "#f2b84b", flash: "#ffffff", text: "#ffde00", sfx: "#2bb38a", image: "#c77dff",
  count: "#e3242b", bass: "#9b5de5" };
export const FX_COLOR = KIND_COLOR;

let previewing: HTMLAudioElement | null = null;
function playUrl(url: string | null) {
  if (!url) return;
  previewing?.pause();
  previewing = new Audio(url);
  previewing.play().catch(() => {});
}
/** Select value for a sound: a built-in name, or "custom:<library id>". */
const soundKey = (s: Sound | null | undefined, asset?: string | null) => (s === "custom" ? `custom:${asset ?? ""}` : s ?? "");
const parseSound = (v: string): { sound: Sound; sound_asset: string | null } =>
  v.startsWith("custom:") ? { sound: "custom", sound_asset: v.slice(7) } : { sound: v as Sound, sound_asset: null };

export default function EffectsPanel({ projectId, timeline, effects, captions, playhead, jobs, onJobs, setFx, seek, audio, setAudio }: {
  projectId: string; timeline: Timeline; effects: Effect[]; captions: CaptionSettings; playhead: number;
  jobs: Job[]; onJobs: () => void; seek: (t: number) => void;
  setFx: (effects: Effect[], captions: CaptionSettings, label: string) => void;
  audio: AudioSettings; setAudio: (a: AudioSettings, label: string) => void;
}) {
  const [status, setStatus] = useState<any>(null);
  const [soundSel, setSoundSel] = useState<string>("beep");
  const [mySounds, setMySounds] = useState<LibraryItem[]>([]);
  const loadMySounds = () => library.list().then((r) => setMySounds(r.sounds)).catch(() => {});
  const sound = parseSound(soundSel);
  const soundLabel = (key: string) => key.startsWith("custom:") ? (mySounds.find((x) => `custom:${x.id}` === key)?.name ?? "My sound") : key;
  /** built-in options + your library sounds (+ the current custom one even if deleted from the library) */
  const soundOptions = (builtins: Sound[], current?: string) => {
    const keys = [...builtins.map((b) => b as string), ...mySounds.map((m) => `custom:${m.id}`)];
    if (current && !keys.includes(current)) keys.push(current);
    return keys.map((k) => <option key={k} value={k}>{k.startsWith("custom:") ? `★ ${soundLabel(k)}` : k}</option>);
  };
  const [level, setLevel] = useState<"strong" | "all">("strong");
  const [custom, setCustom] = useState("");
  const [intensity, setIntensity] = useState<"minimal" | "balanced" | "chaotic">("balanced");
  const [images, setImages] = useState<string[]>([]);
  const [filter, setFilter] = useState<"all" | "censor" | "review">("all");
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const loadStatus = () => call<any>("GET", `/api/projects/${projectId}/fx/status`).then(setStatus).catch(() => {});
  const loadImages = () => call<any>("GET", `/api/projects/${projectId}/fx/images`).then((r) => { setImages(r.images); picturesChanged(); }).catch(() => {});
  useEffect(() => { loadStatus(); loadImages(); }, [projectId]);
  const tJob = jobs.find((j) => j.kind === "transcribe");
  const tActive = tJob && (tJob.status === "queued" || tJob.status === "running");
  const tFailed = tJob && ["failed", "interrupted"].includes(tJob.status);
  useEffect(() => { if (tJob?.status === "succeeded") loadStatus(); }, [tJob?.status]);
  // re-check when clips with different media are added/removed (the status was going stale)
  const mediaKey = useMemo(() => [...new Set(timeline.tracks.flatMap((t) => t.clips.map((c) => c.media_id)))].sort().join(","), [timeline]);
  useEffect(() => {  // after the editor's autosave (~0.7 s) has reached the server
    const a = setTimeout(loadStatus, 1300), b = setTimeout(loadStatus, 3500);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [mediaKey]);

  const rows = useMemo(() => effects.map((e) => ({ e, t: effectTime(timeline, e) }))
    .filter(({ e }) => filter === "all" || (filter === "censor" ? e.kind === "censor" : e.needs_review))
    .sort((a, b) => (a.t ?? 1e12) - (b.t ?? 1e12)), [effects, timeline, filter]);
  const counts = { censor: effects.filter((e) => e.kind === "censor").length, review: effects.filter((e) => e.needs_review && e.enabled).length };

  const replaceAuto = (kinds: (k: EffectKind) => boolean, incoming: Effect[], label: string) =>
    setFx([...effects.filter((e) => !(e.origin === "auto" && kinds(e.kind))), ...incoming], captions, label);
  const patch = (id: string, p: Partial<Effect>, label = "Edit effect") =>
    setFx(effects.map((e) => (e.id === id ? { ...e, ...p } : e)), captions, label);
  /** move an effect to timeline time t (re-pinned to the footage there); false + a message if it can't */
  const moveTo = (e: Effect, t: number) => {
    const r = moveEffectTo(timeline, e, Math.max(0, t));
    if ("error" in r) { toast(r.error, true); return false; }
    setFx(effects.map((x) => (x.id === e.id ? { ...r, needs_review: false } : x)), captions, "Move effect");
    seek(Math.max(0, t));
    return true;
  };
  const [broll, setBroll] = useState<BrollSuggestion[] | null>(null);
  const [brollNote, setBrollNote] = useState("");
  /** Effects from library suggestions, anchored at timeline time t. */
  const brollEffect = async (s: BrollSuggestion): Promise<Effect | null> => {
    await library.use(projectId, s.kind, s.item_id);
    return newEffectAt(timeline, s.t + 0.01, s.kind === "image" ? "image" : "sfx", s.kind === "image"
      ? { asset: s.item_id, y: 0.35 } : { sound: "custom", sound_asset: s.item_id, duration: Math.max(0.05, Math.min(30, s.duration ?? 1)) });
  };
  const addBroll = async (list: BrollSuggestion[]) => {
    try {
      const made = (await Promise.all(list.map(brollEffect))).filter(Boolean) as Effect[];
      if (!made.length) return toast("Those moments aren't on the timeline any more", true);
      if (list.some((s) => s.kind === "image")) loadImages();
      setFx([...effects, ...made], captions, list.length > 1 ? "Add suggestions" : "Add suggestion");
      setBroll((b) => (b ? b.filter((x) => !list.includes(x)) : b));
      toast(`Added ${made.length}`);
    } catch (e: any) { toast(e.message, true); }
  };
  const add = (kind: EffectKind, extra: Partial<Effect> = {}) => {
    if (kind === "text" || kind === "image") {
      // don't stack on top of a pop-up that's already showing here
      const busy = activeEffects(timeline, effects, playhead + 0.05).some(({ e }) => (e.kind === "text" || e.kind === "image") && e.y < 0.5);
      if (busy && extra.y === undefined) extra = { ...extra, y: 0.72 };
    }
    const e = newEffectAt(timeline, playhead, kind, extra);
    if (!e) return toast("Move the playhead over a clip first", true);
    setFx([...effects, e], captions, `Add ${KIND_LABEL[kind]}`);
  };
  const cap = (p: Partial<CaptionSettings>) => setFx(effects, { ...captions, ...p }, "Caption settings");

  const tr = status?.transcript;
  return (
    <div className="pane-body" style={{ display: "grid", gap: 12, alignContent: "start" }}>
      {/* ---------------- transcript */}
      <div className="insp-section">
        <h3 style={{ margin: 0 }}>1 · Transcript</h3>
        {!status ? <span className="muted">…</span> : (<>
          <div style={{ fontSize: 12 }}>{tr.transcribed} of {tr.media_in_edit} clip source(s) transcribed{tr.missing.length === 0 && tr.media_in_edit > 0 ? " ✓" : ""}</div>
          {!status.transcriber ? (
            <div className="muted" style={{ fontSize: 12 }}>Speech-to-text isn't installed (needed for bleeps & captions). Free: in the <span className="mono">backend</span> folder run <span className="mono">pip install -r requirements-ai.txt</span> and restart RJClip.</div>
          ) : (<>
            {tJob && (tActive || tFailed) && <JobRow job={tJob} onChange={onJobs} />}
            {!tActive && <button className="btn sm" disabled={tr.media_in_edit === 0} onClick={async () => {
              try { await call("POST", `/api/projects/${projectId}/transcribe`, {}); onJobs(); } catch (e: any) { toast(e.message, true); }
            }}><Icon name="music" size={13} />{tr.missing.length ? "Transcribe speech" : "Re-transcribe"}</button>}
          </>)}
        </>)}
      </div>

      {/* ---------------- censor */}
      <div className="insp-section">
        <h3 style={{ margin: 0 }}>2 · Bleep swears</h3>
        <div className="insp-grid">
          <label className="field">Sound<div className="row"><select value={soundSel} aria-label="Bleep sound" onChange={(e) => setSoundSel(e.target.value)}>{soundOptions(CENSOR_SOUNDS, soundSel)}</select>
            <button className="btn sm ghost" title="Preview" onClick={() => playUrl(sound.sound === "custom" ? library.url("sound", sound.sound_asset!) : effectSoundUrl(projectId, sound.sound))}><Icon name="play" size={12} /></button></div></label>
          <label className="field">Words<select value={level} onChange={(e) => setLevel(e.target.value as any)}><option value="strong">Strong swears</option><option value="all">+ mild (damn, hell, crap)</option></select></label>
        </div>
        <label className="field">Extra words to bleep (comma separated)<input type="text" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="e.g. a name, a slang word" /></label>
        {tr && tr.transcribed === 0 && (
          <div className="banner" style={{ borderRadius: 3, fontSize: 12 }} data-testid="bleep-needs-transcript">
            <Icon name="warn" size={13} />
            {tr.media_in_edit === 0 ? "Add a clip with speech to the timeline first."
              : !status?.transcriber ? "Bleeping needs the speech transcribed first, and the free transcriber isn't installed yet — see step 1 above."
              : tActive ? "Transcribing… this button turns on when it's done (a long video on a laptop can take several minutes)."
              : tFailed ? "Transcription didn't finish — the reason is shown in step 1 above (click Details). Fix it, then press Transcribe now."
              : <>Bleeping needs the speech transcribed first.
                <button className="btn sm" onClick={async () => {
                  try { await call("POST", `/api/projects/${projectId}/transcribe`, {}); onJobs(); } catch (e: any) { toast(e.message, true); }
                }}>Transcribe now</button></>}
          </div>
        )}
        <button className="btn sm" disabled={!tr || tr.transcribed === 0}
          title={!tr || tr.transcribed === 0 ? "Transcribe the speech first (step 1)" : undefined} onClick={async () => {
          try {
            const r = await call<any>("POST", `/api/projects/${projectId}/fx/censor/suggest`, { sound: sound.sound, sound_asset: sound.sound_asset, level, custom: custom.split(",").map((x) => x.trim()).filter(Boolean) });
            replaceAuto((k) => k === "censor", r.effects, "Find swears");
            const rev = r.effects.filter((e: Effect) => e.needs_review).length;
            toast(r.effects.length ? `${r.effects.length} bleep(s) added${rev ? ` — ${rev} need a check` : ""}` : "No swears found");
          } catch (e: any) { toast(e.message, true); }
        }}>Find & bleep swears</button>
        <div className="dim" style={{ fontSize: 11 }}>The original word is removed from the audio, not just covered. Captions show it masked. Speech recognition can miss or mishear words — review the list below.</div>
      </div>

      {/* ---------------- fun */}
      <div className="insp-section">
        <h3 style={{ margin: 0 }}>3 · Comedy edits</h3>
        <div className="row">
          <select value={intensity} onChange={(e) => setIntensity(e.target.value as any)}><option value="minimal">Minimal</option><option value="balanced">Balanced</option><option value="chaotic">Chaotic</option></select>
          <button className="btn sm" onClick={async () => {
            try {
              const r = await call<any>("POST", `/api/projects/${projectId}/fx/fun/suggest`, { intensity });
              replaceAuto((k) => k !== "censor", r.effects, "Suggest comedy edits");
              toast(r.effects.length ? `${r.effects.length} effect(s) placed on reactions` : "No strong reactions found");
            } catch (e: any) { toast(e.message, true); }
          }}><Icon name="wand" size={13} />Auto-place</button>
        </div>
        <div className="dim" style={{ fontSize: 11 }}>Zooms, shakes, pop-up text and sounds on the loudest reactions. Your images are only used where you place them.</div>
        <div className="row" style={{ flexWrap: "wrap", gap: 4 }}>
          <span className="muted" style={{ fontSize: 11 }}>Add at playhead:</span>
          {(["zoom", "shake", "flash", "text", "sfx", "censor", "bass"] as EffectKind[]).map((k) => (
            <button key={k} className="btn sm" onClick={() => add(k)}>{KIND_LABEL[k]}</button>
          ))}
          <select className="btn sm" value="" onChange={(e) => { if (e.target.value === "__up") fileRef.current?.click(); else if (e.target.value) add("image", { asset: e.target.value }); }}>
            <option value="">Image…</option>
            {images.map((i, n) => <option key={i} value={i}>Image {n + 1}</option>)}
            <option value="__up">Upload image…</option>
          </select>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = "";
            if (!f) return;
            const r = await fetch(`/api/projects/${projectId}/fx/images`, { method: "POST", headers: { "X-RJClip": "1" }, body: f });
            const d = await r.json();
            if (!r.ok) return toast(d.error, true);
            loadImages(); add("image", { asset: d.id });
          }} />
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: 4 }} data-testid="combos">
          <span className="muted" style={{ fontSize: 11 }}>Combos:</span>
          {COMBOS.map((c) => (
            <button key={c.id} className="btn sm" title={c.hint} onClick={() => {
              const made = c.make(timeline, playhead);
              if (!made.length) return toast("Move the playhead over a clip first", true);
              setFx([...effects, ...made], captions, c.label);
            }}>{c.label}</button>
          ))}
        </div>
        <div className="row" style={{ gap: 4, flexWrap: "wrap" }} data-testid="sound-design">
          <button className="btn sm" title="Whooshes into transitions, zooms and pop-ups, a riser and hit into each marker, a hit on big titles" onClick={() => {
            const r = soundDesign(timeline, effects);
            if (!r.added) return toast("Nothing to add sound to yet: add transitions, zooms, pop-up text, markers or big titles first", true);
            setFx(r.effects, captions, "Sound design");
            toast(`Sound design: ${r.added} sound${r.added === 1 ? "" : "s"} (run it again after more edits; your own sounds stay)`);
          }}><Icon name="wand" size={13} />Auto sound design</button>
          {effects.some((e) => e.context === SOUND_DESIGN) && <button className="btn sm ghost" onClick={() =>
            setFx(effects.filter((e) => e.context !== SOUND_DESIGN), captions, "Remove sound design")}>Remove it</button>}
        </div>
        <div data-testid="sound-board" style={{ display: "grid", gap: 4 }}>
          <span className="muted" style={{ fontSize: 11 }}>Sound board — click to drop a sound at the playhead (works while it plays):</span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(76px, 1fr))", gap: 4 }}>
            {SFX.map((sname) => (
              <button key={sname} className="btn xs" onClick={() => add("sfx", { sound: sname })}>{sname}</button>
            ))}
            {mySounds.map((m) => (
              <button key={m.id} className="btn xs" title={m.name} onClick={async () => {
                try { await library.use(projectId, "sound", m.id); } catch (e: any) { return toast(e.message, true); }
                add("sfx", { sound: "custom", sound_asset: m.id, duration: Math.max(0.05, Math.min(30, m.duration ?? 1)) });
              }}><span className="ellipsis">★ {m.name}</span></button>
            ))}
          </div>
        </div>
      </div>

      {/* ---------------- my library */}
      <LibraryPanel bleepSound={sound.sound === "custom" ? sound.sound_asset : null} onChanged={loadMySounds}
        onUseSound={async (s) => {
          try { await library.use(projectId, "sound", s.id); } catch (e: any) { return toast(e.message, true); }
          setSoundSel(`custom:${s.id}`);
          const bleeps = effects.filter((e) => e.kind === "censor");
          if (bleeps.length && confirm(`Use “${s.name}” for your ${bleeps.length} existing bleep(s) too?`)) {
            setFx(effects.map((e) => (e.kind === "censor" ? { ...e, sound: "custom", sound_asset: s.id } : e)), captions, "Bleep sound");
          }
          toast(`Bleeps will use “${s.name}”`);
        }}
        onAddSound={async (s) => {
          try { await library.use(projectId, "sound", s.id); } catch (e: any) { return toast(e.message, true); }
          add("sfx", { sound: "custom", sound_asset: s.id, duration: Math.max(0.05, Math.min(30, s.duration ?? 1)) });
        }}
        onAddImage={async (i) => {
          try { await library.use(projectId, "image", i.id); } catch (e: any) { return toast(e.message, true); }
          loadImages();
          add("image", { asset: i.id });
        }} />

      {/* ---------------- library suggestions */}
      <div className="insp-section" data-testid="broll">
        <div className="row"><h3 style={{ margin: 0 }}>Suggestions from your library</h3><span className="spacer" />
          <button className="btn sm" onClick={async () => {
            try { const r = await library.suggest(projectId); setBroll(r.suggestions); setBrollNote(r.note ?? (r.suggestions.length ? "" : "No good spots found — add keywords (#) to your sounds and images, or transcribe the video.")); }
            catch (e: any) { toast(e.message, true); }
          }}><Icon name="wand" size={13} />Suggest</button></div>
        <div className="dim" style={{ fontSize: 11 }}>Finds where you <em>say</em> an item's name or keywords (#), and big reactions for reaction sounds.</div>
        {brollNote && <div className="muted" style={{ fontSize: 12 }}>{brollNote}</div>}
        {broll && broll.length > 0 && (<>
          {broll.map((s, i) => (
            <div key={i} className="lib-row" data-testid="broll-suggestion">
              <div className="lib-line">
                <button className="btn xs ghost mono" title="Go there" onClick={() => seek(s.t)}>{fmtTime(s.t, false)}</button>
                <Icon name={s.kind === "image" ? "image" : "music"} size={12} />
                <span className="ellipsis grow" title={s.name}>{s.name}</span>
                <span className="dim" style={{ fontSize: 10 }}>{s.why}</span>
                <button className="btn xs" onClick={() => addBroll([s])}><Icon name="plus" size={11} />Add</button>
              </div>
            </div>
          ))}
          <button className="btn sm" onClick={() => addBroll(broll)}>Add all {broll.length}</button>
        </>)}
      </div>

      {/* ---------------- captions */}
      <div className="insp-section">
        <h3 style={{ margin: 0 }}>4 · Captions</h3>
        <label className="row" style={{ fontSize: 12 }}><input type="checkbox" checked={captions.enabled} onChange={(e) => cap({ enabled: e.target.checked })} />Burn animated captions into the export</label>
        <div className="insp-grid">
          <label className="field">Style<select value={captions.style} onChange={(e) => cap({ style: e.target.value as any })}><option value="bold_pop">Bold pop</option><option value="highlight">Word highlight</option><option value="clean">Clean box</option></select></label>
          <label className="field">Position<select value={captions.position} onChange={(e) => cap({ position: e.target.value as any })}><option>bottom</option><option>middle</option><option>top</option></select></label>
          <label className="field">Words per line<input type="number" min={1} max={12} value={captions.max_words} onChange={(e) => cap({ max_words: Math.max(1, Math.min(12, +e.target.value || 4)) })} /></label>
          <label className="field">Size<input type="range" min={0.04} max={0.15} step={0.005} value={captions.size} onChange={(e) => cap({ size: +e.target.value })} /></label>
          <FontSelect label="Caption font" value={captions.font} onChange={(font) => cap({ font })} />
        </div>
        <div className="row" style={{ gap: 8, fontSize: 12, flexWrap: "wrap" }}>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" aria-label="Make key words stand out" checked={!!captions.emphasis} onChange={(e) => cap({ emphasis: e.target.checked })} />
            Make the key word of each line stand out</label>
          {captions.emphasis && <input type="color" aria-label="Key word colour" value={captions.emphasis_color ?? "#00e5ff"} onChange={(e) => cap({ emphasis_color: e.target.value })} />}
        </div>
        {captions.emphasis && <div className="dim" style={{ fontSize: 11 }}>Numbers and amounts first, else the longest word that isn't filler — bigger and in this colour.</div>}
        <a className="btn sm" href={`/api/projects/${projectId}/captions.srt`} download>Download .srt (for YouTube)</a>
      </div>

      {/* ---------------- audio */}
      <div className="insp-section">
        <h3 style={{ margin: 0 }}>5 · Audio</h3>
        <label className="row" style={{ fontSize: 12 }}><input type="checkbox" checked={audio.normalize} onChange={(e) => setAudio({ ...audio, normalize: e.target.checked }, "Loudness")} />
          Normalise loudness to {audio.target_lufs} LUFS {audio.target_lufs === -14 ? "(YouTube's level)" : ""}</label>
        {audio.normalize && <label className="field">Target <span className="mono" style={{ color: "var(--text)" }}>{audio.target_lufs} LUFS</span>
          <input type="range" min={-20} max={-10} step={1} value={audio.target_lufs} onChange={(e) => setAudio({ ...audio, target_lufs: +e.target.value }, "Loudness target")} /></label>}
        <div className="insp-grid">
          <label className="field">Background noise removal
            <select value={audio.noise_reduction} onChange={(e) => setAudio({ ...audio, noise_reduction: e.target.value as any }, "Noise reduction")}>
              <option value="off">Off</option><option value="light">Light</option><option value="medium">Medium</option><option value="strong">Strong</option>
            </select></label>
          <label className="field">Duck music under voice
            <select value={audio.ducking} onChange={(e) => setAudio({ ...audio, ducking: e.target.value as any }, "Ducking")}>
              <option value="off">Off</option><option value="light">Light</option><option value="medium">Medium</option><option value="strong">Strong</option>
            </select></label>
        </div>
        <label className="row" style={{ fontSize: 12 }}><input type="checkbox" checked={audio.enhance_voice} onChange={(e) => setAudio({ ...audio, enhance_voice: e.target.checked }, "Enhance voice")} />
          Enhance voice (cut rumble, add clarity, even out levels)</label>
        <div className="dim" style={{ fontSize: 11 }}>Noise removal and voice enhancement apply to dialogue tracks. Ducking lowers tracks marked as music (♪ button on the track) while someone talks, and lowers everything under a track marked as narration. Noise removal makes exports slower. All applied in the export.</div>
      </div>

      {/* ---------------- list */}
      <div style={{ display: "grid", gap: 6 }}>
        <div className="row"><h3 style={{ margin: 0 }}>Effects ({effects.length})</h3><span className="spacer" />
          <select value={filter} style={{ maxWidth: 140, minWidth: 0 }} aria-label="Show effects" onChange={(e) => setFilter(e.target.value as any)}>
            <option value="all">All</option><option value="censor">Bleeps ({counts.censor})</option><option value="review">Needs check ({counts.review})</option>
          </select></div>
        {rows.length === 0 && <div className="muted" style={{ fontSize: 12 }}>None yet.</div>}
        {rows.slice(0, 400).map(({ e, t }) => (
          <div key={e.id} data-effect={e.id} className="fx-card" style={{ border: "1px solid var(--line)", borderRadius: 3, padding: 8, display: "grid", gap: 6, opacity: e.enabled && t !== null ? 1 : 0.5, borderLeft: `3px solid ${KIND_COLOR[e.kind]}` }}>
            <div className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={e.enabled} title="Use this effect" onChange={(ev) => patch(e.id, { enabled: ev.target.checked, needs_review: false }, ev.target.checked ? "Enable effect" : "Disable effect")} />
              <strong className="ellipsis" style={{ fontSize: 12 }} title={KIND_LABEL[e.kind]}>{KIND_LABEL[e.kind]}</strong>
              <button className="btn sm ghost" title="Play from just before it" aria-label="Go to effect" disabled={t === null} onClick={() => t !== null && seek(Math.max(0, t - 0.5))}><Icon name="play" size={11} /></button>
              {e.needs_review && <span className="chip warn" title="Low confidence or very short word — check it">check</span>}
              <span className="spacer" />
              <button className="btn sm ghost danger" title="Delete" onClick={() => setFx(effects.filter((x) => x.id !== e.id), captions, "Delete effect")}><Icon name="trash" size={12} /></button>
            </div>
            <div className="row fx-time" style={{ gap: 4 }}>
              <span className="muted" style={{ fontSize: 11 }}>At</span>
              <TimeField value={t} onCommit={(v) => moveTo(e, v)} />
              <button className="btn xs ghost" disabled={t === null} title="0.1 s earlier" onClick={() => t !== null && moveTo(e, t - 0.1)}>−0.1s</button>
              <button className="btn xs ghost" disabled={t === null} title="0.1 s later" onClick={() => t !== null && moveTo(e, t + 0.1)}>+0.1s</button>
              <button className="btn xs ghost" title={`Start it at the playhead (${fmtTime(playhead)})`} onClick={() => moveTo(e, playhead)}>To playhead</button>
            </div>
            {e.kind === "censor" && (<>
              <div style={{ fontSize: 12 }}>“{e.word}” {e.confidence != null && <span className="dim">({Math.round(e.confidence * 100)}% sure)</span>}</div>
              {e.context && <div className="dim" style={{ fontSize: 11 }}>…{e.context}…</div>}
            </>)}
            {e.kind === "bass" && <label className="field">Crunch {Math.round(e.intensity * 100)}%<input type="range" min={0} max={1} step={0.05} value={e.intensity} onChange={(ev) => patch(e.id, { intensity: +ev.target.value })} /></label>}
            {e.kind === "count" && <div className="row" style={{ fontSize: 12, gap: 6 }}>
              <span className="muted">Sound</span>
              <select value={e.sound ?? ""} onChange={(ev) => patch(e.id, { sound: (ev.target.value || null) as Sound | null, sound_asset: null }, "Step sound")}>
                <option value="">None</option>{SFX.map((x) => <option key={x} value={x}>{x}</option>)}
              </select></div>}
            {(e.kind === "censor" || e.kind === "sfx") && (
              <div className="row"><select value={soundKey(e.sound, e.sound_asset)} onChange={async (ev) => {
                const v = parseSound(ev.target.value);
                if (v.sound === "custom") { try { await library.use(projectId, "sound", v.sound_asset!); } catch (err: any) { return toast(err.message, true); } }
                patch(e.id, v);
              }}>{soundOptions(e.kind === "censor" ? CENSOR_SOUNDS : SFX, soundKey(e.sound, e.sound_asset))}</select>
                <button className="btn sm ghost" onClick={() => playUrl(effectSoundUrl(projectId, e.sound, e.sound_asset))}><Icon name="play" size={12} /></button>
                {e.kind === "censor" && <>
                  <button className="btn sm ghost" title="Start earlier" onClick={() => patch(e.id, { source_time: Math.max(0, e.source_time - 0.05), duration: e.duration + 0.05 })}>◀+</button>
                  <button className="btn sm ghost" title="End later" onClick={() => patch(e.id, { duration: Math.min(30, e.duration + 0.05) })}>+▶</button>
                </>}
              </div>
            )}
            {e.kind === "text" && <div className="row">
              <input type="text" maxLength={40} value={e.text ?? ""} onChange={(ev) => patch(e.id, { text: ev.target.value || " " })} />
              <input type="color" value={e.color} onChange={(ev) => patch(e.id, { color: ev.target.value })} />
            </div>}
            {(e.kind === "zoom") && <label className="field">Zoom {Math.round(e.scale * 100)}%<input type="range" min={1.05} max={2} step={0.05} value={e.scale} onChange={(ev) => patch(e.id, { scale: +ev.target.value })} /></label>}
            {(e.kind === "text" || e.kind === "image" || e.kind === "zoom") && (
              <div className="insp-grid">
                <label className="field">Across<input type="range" min={0} max={1} step={0.02} value={e.x} onChange={(ev) => patch(e.id, { x: +ev.target.value })} /></label>
                <label className="field">Down<input type="range" min={0} max={1} step={0.02} value={e.y} onChange={(ev) => patch(e.id, { y: +ev.target.value })} /></label>
              </div>
            )}
            {e.kind !== "censor" && e.kind !== "flash" && <label className="field">Length {e.duration.toFixed(1)}s<input type="range" min={0.2} max={5} step={0.1} value={e.duration} onChange={(ev) => patch(e.id, { duration: +ev.target.value })} /></label>}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The effect's time in the edit, as a box you can type into ("20.8", "0:20.80", "1:02.5").
 *  Enter or leaving the box moves the effect there; Esc (or a time that isn't one) puts it back. */
function TimeField({ value, onCommit }: { value: number | null; onCommit: (t: number) => boolean }) {
  const shown = value === null ? "" : fmtTime(value);
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);  // Esc: the blur that follows must not apply the typed time
  useEffect(() => { if (!editing) setText(shown); }, [shown, editing]);
  const commit = () => {
    setEditing(false);
    if (cancelled.current) { cancelled.current = false; setText(shown); return; }
    if (text.trim() === shown) return;
    const v = parseTime(text);
    if (v === null || !onCommit(v)) setText(shown);
  };
  return (
    <input className="mono fx-time-input" aria-label="Effect time" title="Type a time (e.g. 20.8 or 0:20.8) and press Enter to move it there"
      placeholder={value === null ? "cut from edit" : ""} value={editing ? text : shown || text}
      onFocus={(ev) => { setEditing(true); setText(shown); ev.target.select(); }}
      onChange={(ev) => setText(ev.target.value)} onBlur={commit}
      onKeyDown={(ev) => {
        if (ev.key === "Enter") (ev.target as HTMLInputElement).blur();
        else if (ev.key === "Escape") { ev.stopPropagation(); cancelled.current = true; (ev.target as HTMLInputElement).blur(); }
      }} />
  );
}

