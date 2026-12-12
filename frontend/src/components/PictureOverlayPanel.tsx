import React, { useEffect, useRef, useState } from "react";
import { call } from "../api";
import { OV_LIMITS, PRESET_LABELS, addIntroCard, addOverlay, overlayEnd, poseAt, removeOverlay, removeOverlayKey, setOverlayKey, updateOverlay } from "../timeline/imageov";
import type { OpResult } from "../timeline/ops";
import type { ImageOverlay, OverlayProp, Timeline } from "../timeline/types";

const KEY_PROPS: [OverlayProp, string][] = [["x", "Across"], ["y", "Down"], ["scale", "Zoom"], ["opacity", "Opacity"]];

/** Phase 23: pictures over the video, with motion presets (shake, zoom, slide, bounce, Ken Burns) and keyframes. */
export default function PictureOverlayPanel({ projectId, timeline, playhead, commit }: {
  projectId: string; timeline: Timeline; playhead: number;
  commit: (r: OpResult, label: string, coalesce?: boolean) => boolean;
}) {
  const overlays = [...(timeline.overlays ?? [])].sort((a, b) => a.start - b.start);
  const [sel, setSel] = useState<string | null>(null);
  const [pictures, setPictures] = useState<string[]>([]);
  const [pick, setPick] = useState("");
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    call<{ images: string[] }>("GET", `/api/projects/${projectId}/fx/images`).then((r) => {
      setPictures(r.images);
      setPick((p) => p || r.images[0] || "");
    }).catch(() => {});
  }, [projectId]);
  const cur: ImageOverlay | null = overlays.find((o) => o.id === sel) ?? null;
  const set = (patch: Partial<ImageOverlay>, label: string, coalesce = true) => {
    if (cur) commit(updateOverlay(timeline, cur.id, patch), label, coalesce);
  };
  const u = cur ? Math.max(0, Math.min(cur.duration, playhead - cur.start)) : 0;
  const pose = cur ? poseAt(cur, u) : null;

  return (
    <div className="insp-section" data-testid="overlay-panel" style={{ marginBottom: 0 }}>
      <h3 style={{ margin: 0 }}>Pictures over the video</h3>
      <div className="dim" style={{ fontSize: 11, marginBottom: 6 }}>
        A picture (any PNG, JPEG, WebP or GIF), placed over the video. Give it a motion preset, or keyframes at two or more moments.
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        {pictures.length > 0 && (
          <>
            <select aria-label="Picture to add" value={pick} onChange={(e) => setPick(e.target.value)}>
              {pictures.map((p, i) => <option key={p} value={p}>Picture {i + 1}</option>)}
            </select>
            <img alt="" src={`/api/projects/${projectId}/fx/images/${pick}`} style={{ height: 28, borderRadius: 3 }} />
            <button className="btn sm" data-testid="overlay-add" onClick={() => {
              const r = addOverlay(timeline, pick, playhead, 4);
              if (commit(r, "Add a picture") && r.id) setSel(r.id);
            }}>Add at playhead</button>
            <button className="btn sm" data-testid="intro-add" title="A picture on a black frame that fades in, holds and fades out"
              onClick={() => {
                const r = addIntroCard(timeline, pick, playhead, 4);
                if (commit(r, "Add an intro card") && r.id) setSel(r.id);
              }}>Intro card</button>
          </>
        )}
        <button className="btn sm" data-testid="overlay-upload" onClick={() => fileRef.current?.click()}>Upload picture…</button>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden data-testid="overlay-file" onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = "";
          if (!f) return;
          setErr("");
          const r = await fetch(`/api/projects/${projectId}/fx/images`, { method: "POST", headers: { "X-RJClip": "1" }, body: f });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) return setErr(d.error || "Could not add that picture");
          setPictures((list) => [...list, d.id]);
          setPick(d.id);
        }} />
      </div>
      {err && <div role="alert" style={{ color: "var(--danger, #c33)", fontSize: 12, marginTop: 4 }}>{err}</div>}
      {pictures.length === 0 && <div className="dim" style={{ fontSize: 12, marginTop: 4 }}>Any PNG, JPEG, WebP or GIF works. Upload one to start.</div>}

      {overlays.length > 0 && (
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 8 }} role="listbox" aria-label="Pictures">
          {overlays.map((o, i) => (
            <button key={o.id} className={"btn sm" + (o.id === sel ? " on" : "")} data-testid="overlay-item"
              onClick={() => setSel(o.id)}>{o.label || `Picture ${i + 1}`} · {o.start.toFixed(1)}s</button>
          ))}
        </div>
      )}

      {cur && pose && (
        <div style={{ display: "grid", gap: 6, marginTop: 8 }} data-testid="overlay-editor">
          <label className="field">Label
            <input value={cur.label} maxLength={60} onChange={(e) => set({ label: e.target.value }, "Rename picture")} />
          </label>
          <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <input type="checkbox" data-testid="overlay-backdrop" checked={!!cur.backdrop}
              onChange={(e) => set({ backdrop: e.target.checked }, "Black background", false)} />
            Black background behind the picture
          </label>
          <label className="field">Motion
            <select value={cur.preset} onChange={(e) => set({ preset: e.target.value as ImageOverlay["preset"] }, "Set motion", false)}>
              {PRESET_LABELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          {cur.preset !== "none" && (
            <label className="field">Strength {Math.round(cur.strength * 100)}%
              <input type="range" min={0} max={1} step={0.05} value={cur.strength}
                onChange={(e) => set({ strength: Number(e.target.value) }, "Motion strength")} />
            </label>
          )}
          <label className="field">Start (s)
            <input type="number" step={0.1} min={0} value={cur.start} onChange={(e) => set({ start: Number(e.target.value) }, "Move picture")} />
          </label>
          <label className="field">Length (s)
            <input type="number" step={0.1} min={0.1} value={cur.duration} onChange={(e) => set({ duration: Number(e.target.value) }, "Picture length")} />
          </label>
          <label className="field">Width {Math.round(cur.size * 100)}% of the frame
            <input type="range" min={0.03} max={1} step={0.01} value={cur.size} onChange={(e) => set({ size: Number(e.target.value) }, "Picture size")} />
          </label>
          <label className="field">Opacity {Math.round(cur.opacity * 100)}%
            <input type="range" min={0} max={1} step={0.01} value={cur.opacity} onChange={(e) => set({ opacity: Number(e.target.value) }, "Picture opacity")} />
          </label>
          <label className="field">Across the frame {Math.round(cur.x * 100)}%
            <input type="range" min={0} max={1} step={0.01} value={cur.x} onChange={(e) => set({ x: Number(e.target.value) }, "Picture position")} />
          </label>
          <label className="field">Down the frame {Math.round(cur.y * 100)}%
            <input type="range" min={0} max={1} step={0.01} value={cur.y} onChange={(e) => set({ y: Number(e.target.value) }, "Picture position")} />
          </label>

          <div className="dim" style={{ fontSize: 11 }}>
            Keyframes (times from the picture's start). Move the playhead inside the picture, then press Key.
          </div>
          {KEY_PROPS.map(([prop, name]) => {
            const kfs = cur.keyframes[prop] ?? [];
            const [lo, hi] = OV_LIMITS[prop];
            const now = pose[prop];
            const inside = playhead >= cur.start - 0.02 && playhead <= overlayEnd(cur) + 0.02;   // 20 ms: a seek can land a hair early
            return (
              <div key={prop} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }} data-testid={`keys-${prop}`}>
                <span style={{ minWidth: 70, fontSize: 12 }}>{name}</span>
                <button className="btn sm" data-testid={`key-${prop}`} disabled={!inside}
                  title="Set a keyframe here, using the picture's value at the playhead"
                  onClick={() => {
                    const v = Math.max(lo, Math.min(hi, now));
                    commit(setOverlayKey(timeline, cur.id, prop, u, v), `Key ${name.toLowerCase()}`, false);
                  }}>Key</button>
                <input type="number" aria-label={`${name} value at playhead`} disabled={!inside} style={{ width: 78 }}
                  step={prop === "scale" ? 0.05 : 0.01} min={lo} max={hi}
                  key={`${cur.id}-${prop}-${u.toFixed(2)}`} defaultValue={Number(now.toFixed(3))}
                  title="Type a value to set a keyframe at the playhead (Enter)"
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                  onBlur={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isFinite(v) || !inside) return;
                    const clamped = Math.max(lo, Math.min(hi, v));
                    if (Math.abs(clamped - now) < 1e-6) return;
                    commit(setOverlayKey(timeline, cur.id, prop, u, clamped), `Set ${name.toLowerCase()} key`, true);
                  }} />
                {kfs.map((k) => (
                  <span key={k.t} className="chip" style={{ fontSize: 11 }}>
                    {k.t.toFixed(1)}s → {prop === "scale" ? `×${k.v.toFixed(2)}` : `${Math.round(k.v * 100)}%`}
                    <button aria-label={`Remove ${name} keyframe at ${k.t.toFixed(1)} seconds`} style={{ marginLeft: 4 }}
                      onClick={() => commit(removeOverlayKey(timeline, cur.id, prop, k.t), `Remove ${name.toLowerCase()} key`, false)}>×</button>
                  </span>
                ))}
              </div>
            );
          })}

          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn sm danger" data-testid="overlay-remove" onClick={() => {
              if (commit(removeOverlay(timeline, cur.id), "Remove picture", false)) setSel(null);
            }}>Remove picture</button>
          </div>
        </div>
      )}
    </div>
  );
}
