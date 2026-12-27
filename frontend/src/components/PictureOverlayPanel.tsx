import React, { useRef, useState } from "react";
import { effectSoundUrl, fmtTime } from "../api";
import { PICTURE_TYPES, pictureUrl, uploadPicture, usePictures } from "../pictures";
import {
  INTRO_DEFAULTS, OV_LIMITS, PRESET_LABELS, addIntroCard, addOverlay, duplicateOverlay, overlayEnd, poseAt, removeOverlay, removeOverlayKey, setOverlayEase,
  setOverlayKey, updateOverlay, type IntroOptions,
} from "../timeline/imageov";
import type { OpResult } from "../timeline/ops";
import type { ImageOverlay, OverlayProp, Sound, Timeline } from "../timeline/types";
import CurveEditor from "./CurveEditor";
import { Icon } from "./ui";

const KEY_PROPS: [OverlayProp, string, number, string][] = [["x", "Across", 0.01, "%"], ["y", "Down", 0.01, "%"], ["scale", "Zoom", 0.05, "×"],
  ["rotation", "Turn", 5, "°"], ["opacity", "Opacity", 0.01, "%"]];
export const PICTURE_SOUNDS: [Sound, string][] = [["boom", "Boom"], ["impact", "Impact"], ["whoosh", "Whoosh"], ["riser", "Riser"], ["ding", "Ding"], ["pop", "Pop"],
  ["airhorn", "Air horn"], ["boing", "Boing"], ["scratch", "Record scratch"], ["honk", "Honk"], ["quack", "Quack"]];
const show = (prop: OverlayProp, v: number) => (prop === "scale" ? `×${v.toFixed(2)}` : prop === "rotation" ? `${Math.round(v)}°` : `${Math.round(v * 100)}%`);

function SoundPick({ projectId, value, onChange, label }: { projectId: string; value: Sound | null; onChange: (s: Sound | null) => void; label: string }) {
  return (
    <div className="row" style={{ gap: 4 }}>
      <select aria-label={label} value={value ?? ""} onChange={(e) => onChange((e.target.value || null) as Sound | null)} style={{ flex: 1, minWidth: 0 }}>
        <option value="">No sound</option>
        {PICTURE_SOUNDS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <button className="btn icon sm ghost" title="Hear it" aria-label="Hear the sound" disabled={!value}
        onClick={() => { const u = value && effectSoundUrl(projectId, value, null); if (u) new Audio(u).play().catch(() => {}); }}><Icon name="play" size={12} /></button>
    </div>
  );
}

/** Pictures over the video (Phase 23; Phase 24: turn, drawn motion curves, GIFs, sounds, intro cards). */
export default function PictureOverlayPanel({ projectId, timeline, playhead, seek, commit, sel, setSel }: {
  projectId: string; timeline: Timeline; playhead: number; seek: (t: number) => void;
  sel: string | null; setSel: (id: string | null) => void;
  commit: (r: OpResult, label: string, coalesce?: boolean) => boolean;
}) {
  const overlays = [...(timeline.overlays ?? [])].sort((a, b) => a.start - b.start);
  const pics = usePictures(projectId);
  const [picked, setPick] = useState("");
  const pick = pics.ids.includes(picked) ? picked : pics.ids[pics.ids.length - 1] ?? "";
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [introOpen, setIntroOpen] = useState(false);
  const [intro, setIntro] = useState<IntroOptions>(INTRO_DEFAULTS);
  const [curveFor, setCurveFor] = useState<{ prop: OverlayProp; t: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cur: ImageOverlay | null = overlays.find((o) => o.id === sel) ?? null;
  const set = (patch: Partial<ImageOverlay>, label: string, coalesce = true) => {
    if (cur) commit(updateOverlay(timeline, cur.id, patch), label, coalesce);
  };
  const u = cur ? Math.max(0, Math.min(cur.duration, playhead - cur.start)) : 0;
  const pose = cur ? poseAt(cur, u) : null;
  const inside = !!cur && playhead >= cur.start - 0.02 && playhead <= overlayEnd(cur) + 0.02;   // 20 ms: a seek can land a hair early
  /** Position/size sliders: with keyframes on that property they set one at the playhead. */
  const change = (prop: OverlayProp, v: number, plain: Partial<ImageOverlay>, label: string) => {
    if (!cur) return;
    if ((cur.keyframes[prop] ?? []).length && inside) commit(setOverlayKey(timeline, cur.id, prop, u, v), `Key ${label.toLowerCase()}`, true);
    else set(plain, label);
  };
  const upload = async (files: FileList | File[] | null) => {
    if (!files?.length) return;
    setErr(""); setBusy(true);
    try { let id = ""; for (const f of Array.from(files)) id = await uploadPicture(projectId, f); setPick(id); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const ck = curveFor && cur?.keyframes[curveFor.prop]?.find((k) => Math.abs(k.t - curveFor.t) < 0.006);

  return (
    <div className="insp-section" data-testid="overlay-panel" style={{ marginBottom: 0 }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); upload(e.dataTransfer.files); } }}>
      <h3 style={{ margin: 0 }}>Pictures over the video</h3>
      <div className="pic-grid" role="listbox" aria-label="Pictures in this project">
        {pics.ids.map((id, i) => (
          <button key={id} role="option" aria-selected={id === pick} className={"pic-tile" + (id === pick ? " on" : "")} title={`Picture ${i + 1}${pics.anims[id] ? " (animated)" : ""}`}
            data-testid="pic-tile" data-id={id} onClick={() => setPick(id)}>
            <img alt={`Picture ${i + 1}`} src={pictureUrl(projectId, id)} />{pics.anims[id] && <span className="pic-badge">GIF</span>}
          </button>
        ))}
        <button className="pic-tile add" data-testid="overlay-upload" disabled={busy} title="PNG, JPEG, WebP or GIF (animated ones play)" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={16} /><span>{busy ? "Adding…" : "Add picture"}</span></button>
        <input ref={fileRef} type="file" multiple accept={PICTURE_TYPES} hidden data-testid="overlay-file"
          onChange={(e) => { const f = e.target.files; const list: File[] = f ? Array.from(f) : []; e.target.value = ""; upload(list); }} />
      </div>
      {err && <div role="alert" className="note-err">{err}</div>}
      <div className="row" style={{ gap: 6 }}>
        <button className="btn sm" data-testid="overlay-add" disabled={!pick} style={{ flex: 1, justifyContent: "center" }} onClick={() => {
          const r = addOverlay(timeline, pick, playhead, Math.max(4, pics.anims[pick]?.total ?? 0));
          if (commit(r, "Add a picture") && r.id) setSel(r.id);
        }}><Icon name="plus" size={13} />Place at playhead</button>
        <button className={"btn sm" + (introOpen ? " on" : "")} data-testid="intro-open" disabled={!pick} aria-expanded={introOpen} style={{ flex: 1, justifyContent: "center" }}
          title="The picture on a black screen with a sound, before the video starts" onClick={() => setIntroOpen(!introOpen)}><Icon name="film" size={13} />Intro card</button>
      </div>

      {introOpen && pick && (
        <div className="sub-card" data-testid="intro-options">
          <div className="insp-grid">
            <label className="field">Length (s)
              <input type="number" min={1} max={30} step={0.5} value={intro.duration} onChange={(e) => setIntro({ ...intro, duration: Number(e.target.value) || 1 })} /></label>
            <label className="field">Appears
              <select aria-label="How the intro appears" value={intro.style} onChange={(e) => setIntro({ ...intro, style: e.target.value as IntroOptions["style"] })}>
                <option value="fade">Fades in and out</option><option value="cut">Hard cut</option></select></label>
          </div>
          <label className="field">Sound<SoundPick projectId={projectId} label="Intro sound" value={intro.sound} onChange={(sound) => setIntro({ ...intro, sound })} /></label>
          <label className="check"><input type="checkbox" checked={intro.makeRoom} onChange={(e) => setIntro({ ...intro, makeRoom: e.target.checked })} />
            Hold the video back until it ends</label>
          <button className="btn sm primary" data-testid="intro-add" style={{ justifyContent: "center" }} onClick={() => {
            const r = addIntroCard(timeline, pick, playhead, intro);
            if (commit(r, "Add an intro card") && r.id) { setSel(r.id); setIntroOpen(false); }
          }}>Add at {fmtTime(playhead)}</button>
        </div>
      )}

      {overlays.length > 0 && (
        <div className="pic-list" role="listbox" aria-label="Pictures">
          {overlays.map((o, i) => (
            <button key={o.id} role="option" aria-selected={o.id === sel} className={"pic-row" + (o.id === sel ? " on" : "")} data-testid="overlay-item"
              onClick={() => { setSel(o.id === sel ? null : o.id); if (o.id !== sel) seek(o.start + Math.min(0.5, o.duration / 2)); }}>
              <img alt="" src={pictureUrl(projectId, o.asset)} /><span className="ellipsis grow">{o.label || `Picture ${i + 1}`}</span>
              <span className="mono dim">{fmtTime(o.start)} · {o.duration.toFixed(1)} s</span></button>
          ))}
        </div>
      )}

      {cur && pose && (
        <div className="sub-card" data-testid="overlay-editor">
          <div className="dim" style={{ fontSize: 11 }}>Drag the picture on the preview to place it. Its corner resizes, the round handle turns it.</div>
          <label className="field">Label
            <input type="text" value={cur.label} maxLength={60} onChange={(e) => set({ label: e.target.value }, "Rename picture")} />
          </label>
          <div className="insp-grid">
            <label className="field">Start (s)
              <input type="number" step={0.1} min={0} value={cur.start} onChange={(e) => set({ start: Number(e.target.value) }, "Move picture")} /></label>
            <label className="field">Length (s)
              <input type="number" step={0.1} min={0.1} value={cur.duration} onChange={(e) => set({ duration: Number(e.target.value) }, "Picture length")} /></label>
            <label className="field">Motion
              <select aria-label="Motion" value={cur.preset} onChange={(e) => set({ preset: e.target.value as ImageOverlay["preset"] }, "Set motion", false)}>
                {PRESET_LABELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select></label>
            <label className="field">Strength {Math.round(cur.strength * 100)}%
              <input type="range" aria-label="Motion strength" min={0} max={1} step={0.05} value={cur.strength} disabled={cur.preset === "none"}
                onChange={(e) => set({ strength: Number(e.target.value) }, "Motion strength")} /></label>
            <label className="field">Width {Math.round(cur.size * 100)}%
              <input type="range" aria-label="Width" min={0.03} max={1} step={0.01} value={cur.size} onChange={(e) => set({ size: Number(e.target.value) }, "Picture size")} /></label>
            <label className="field">Opacity {Math.round(pose.opacity * 100)}%
              <input type="range" aria-label="Opacity" min={0} max={1} step={0.01} value={pose.opacity}
                onChange={(e) => change("opacity", +e.target.value, { opacity: +e.target.value }, "Opacity")} /></label>
          </div>
          <div className="field">Sound with the picture<SoundPick projectId={projectId} label="Picture sound" value={cur.sound ?? null}
            onChange={(sound) => set({ sound }, "Picture sound", false)} /></div>
          {cur.sound && <label className="field">Sound level {Math.round((cur.sound_volume ?? 0.8) * 100)}%
            <input type="range" aria-label="Picture sound level" min={0} max={2} step={0.05} value={cur.sound_volume ?? 0.8} onChange={(e) => set({ sound_volume: +e.target.value }, "Picture sound level")} /></label>}
          <label className="check">
            <input type="checkbox" data-testid="overlay-backdrop" checked={!!cur.backdrop}
              onChange={(e) => set({ backdrop: e.target.checked }, "Black background", false)} />Black background behind the picture</label>
          {pics.anims[cur.asset] && <label className="check"><input type="checkbox" data-testid="overlay-animate" checked={cur.animate !== false}
            onChange={(e) => set({ animate: e.target.checked }, "Play the animation", false)} />Play the animation</label>}

          <div className="lib-head">Keyframes</div>
          <div className="dim" style={{ fontSize: 11 }}>Put a value at two moments and the picture moves between them. Click a key's time to choose how it moves on.</div>
          {KEY_PROPS.map(([prop, name, step, unit]) => {
            const kfs = cur.keyframes[prop] ?? [];
            const [lo, hi] = OV_LIMITS[prop];
            const now = pose[prop], k100 = unit === "%" ? 100 : 1;
            return (
              <div key={prop} className="key-row" data-testid={`keys-${prop}`}>
                <span className="key-name">{name}</span>
                <span className="key-input"><input type="number" aria-label={`${name} value at playhead`} disabled={!inside}
                  step={step * k100} min={lo * k100} max={hi * k100}
                  key={`${cur.id}-${prop}-${u.toFixed(2)}-${now.toFixed(4)}`} defaultValue={Number((now * k100).toFixed(2))}
                  title="Type a value and press Enter to set a keyframe at the playhead"
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                  onBlur={(e) => {
                    const v = Number(e.target.value) / k100;
                    if (!Number.isFinite(v) || !inside) return;
                    const c = Math.max(lo, Math.min(hi, v));
                    if (Math.abs(c - now) < 5e-5) return;
                    commit(setOverlayKey(timeline, cur.id, prop, u, c), `Set ${name.toLowerCase()} key`, true);
                  }} /><i>{unit}</i></span>
                <button className="btn sm key-btn" data-testid={`key-${prop}`} disabled={!inside} title={inside ? "Set a keyframe here" : "Move the playhead over the picture first"}
                  onClick={() => commit(setOverlayKey(timeline, cur.id, prop, u, Math.max(lo, Math.min(hi, now))), `Key ${name.toLowerCase()}`, false)}><span className="dia" />Key</button>
                <div className="key-chips">{kfs.map((k, i) => (
                  <span key={k.t} className={"key-chip" + (curveFor?.prop === prop && Math.abs(curveFor.t - k.t) < 0.006 ? " on" : "")}>
                    <button className="mono" aria-label={`${name} key at ${k.t.toFixed(1)} seconds`} title={i < kfs.length - 1 ? "Choose how it moves on from here" : "Go to this key"}
                      onClick={() => { seek(cur.start + k.t); setCurveFor(i < kfs.length - 1 ? { prop, t: k.t } : null); }}>{k.t.toFixed(1)}s {show(prop, k.v)}</button>
                    <button aria-label={`Remove ${name} keyframe at ${k.t.toFixed(1)} seconds`}
                      onClick={() => commit(removeOverlayKey(timeline, cur.id, prop, k.t), `Remove ${name.toLowerCase()} key`, false)}>×</button>
                  </span>))}</div>
                {ck && curveFor?.prop === prop && <CurveEditor value={ck} onChange={(ease, curve, live) =>
                  commit(setOverlayEase(timeline, cur.id, prop, ck.t, ease, curve), "Motion curve", live)} />}
              </div>
            );
          })}
          <div className="row" style={{ gap: 6 }}>
            <button className="btn sm" onClick={() => { const r = duplicateOverlay(timeline, cur.id); if (commit(r, "Duplicate picture", false) && r.id) setSel(r.id); }}><Icon name="copy" size={13} />Duplicate</button>
            <button className="btn sm danger" data-testid="overlay-remove" onClick={() => {
              if (commit(removeOverlay(timeline, cur.id), "Remove picture", false)) setSel(null);
            }}><Icon name="trash" size={13} />Remove</button>
          </div>
        </div>
      )}
    </div>
  );
}
