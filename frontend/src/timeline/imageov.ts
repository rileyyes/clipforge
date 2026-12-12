// Phase 23: picture overlays — motion presets, Ken Burns and keyframes.
// Mirrors backend/app/imageov.py (pose_at, preset_py) and look.value_at. The shared vectors in
// backend/tests/data/imageov_vectors.json are checked by both test suites, so the two can't drift.
import { newId, type OpResult } from "./ops";
import { OVERLAY_PRESETS, type ImageOverlay, type Keyframe, type OverlayPreset, type OverlayProp, type Timeline } from "./types";

export const OV_LIMITS: Record<OverlayProp, [number, number]> = {
  x: [-0.5, 1.5], y: [-0.5, 1.5], scale: [0.02, 5], opacity: [0, 1],
};
export const OV_MAX_KEYFRAMES = 64;
export const OV_MAX_COUNT = 200;
export const OV_DURATION: [number, number] = [0.1, 3600];

export const PRESET_LABELS: [OverlayPreset, string][] = [
  ["none", "No motion"], ["shake", "Shake"], ["zoom", "Zoom in"],
  ["slide_left", "Slide in from left"], ["slide_right", "Slide in from right"],
  ["slide_up", "Slide up"], ["slide_down", "Slide down"],
  ["bounce", "Bounce"], ["kenburns", "Ken Burns (slow zoom and pan)"],
];

const round = (x: number) => Math.round(x * 1e6) / 1e6;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** Same rules as look.value_at: hold, linear, or smoothstep ('ease') towards the next keyframe. */
export function valueAt(kfs: Keyframe[] | undefined, t: number, dflt: number): number {
  if (!kfs || kfs.length === 0) return dflt;
  if (t <= kfs[0].t) return kfs[0].v;
  for (let i = 0; i + 1 < kfs.length; i++) {
    const a = kfs[i], b = kfs[i + 1];
    if (t < b.t) {
      if (a.ease === "hold") return a.v;
      let p = (t - a.t) / (b.t - a.t);
      if (a.ease === "ease") p = p * p * (3 - 2 * p);
      return a.v + (b.v - a.v) * p;
    }
  }
  return kfs[kfs.length - 1].v;
}

/** The preset's offset at local time u: [dx, dy] as frame fractions, and a scale multiplier. */
export function presetOffset(ov: ImageOverlay, u: number): [number, number, number] {
  const s = ov.strength, D = ov.duration;
  switch (ov.preset) {
    case "shake": {
      const env = Math.max(0, 1 - u);
      return [0.04 * s * env * Math.sin(u * 47), 0.04 * s * env * Math.cos(u * 53), 1];
    }
    case "zoom":
      return [0, 0, 1 + 0.6 * s * Math.min(1, u / 0.5)];
    case "slide_left":
    case "slide_right":
    case "slide_up":
    case "slide_down": {
      const d = (0.2 + 0.6 * s) * (1 - Math.min(1, u / 0.5));
      if (ov.preset === "slide_left") return [-d, 0, 1];
      if (ov.preset === "slide_right") return [d, 0, 1];
      if (ov.preset === "slide_up") return [0, d, 1];
      return [0, -d, 1];
    }
    case "bounce":
      return [0, -0.15 * s * Math.abs(Math.sin(u * Math.PI * 2.2)) * Math.max(0, 1 - u / 1.4), 1];
    case "kenburns": {
      const f = D > 0 ? Math.min(1, u / D) : 1;
      return [-0.06 * s * f, 0, 1 + 0.3 * s * f];
    }
    default:
      return [0, 0, 1];
  }
}

/** Where the picture is at local time u (seconds since the overlay started). */
export function poseAt(ov: ImageOverlay, u: number): { x: number; y: number; scale: number; opacity: number } {
  const [dx, dy, mult] = presetOffset(ov, u);
  const k = ov.keyframes;
  return {
    x: valueAt(k.x, u, ov.x) + dx,
    y: valueAt(k.y, u, ov.y) + dy,
    scale: valueAt(k.scale, u, 1) * mult,
    opacity: valueAt(k.opacity, u, ov.opacity),
  };
}

export function overlayEnd(ov: ImageOverlay): number {
  return ov.start + ov.duration;
}

// ---------------------------------------------------------------- edits (each returns a new timeline)

export function addOverlay(tl: Timeline, asset: string, at: number, duration = 4): OpResult & { id?: string } {
  if (!asset) return { error: "Pick a picture first" };
  if ((tl.overlays ?? []).length >= OV_MAX_COUNT) return { error: `Up to ${OV_MAX_COUNT} pictures` };
  const ov: ImageOverlay = {
    id: newId(), asset, label: "", start: round(Math.max(0, at)), duration: round(clamp(duration, ...OV_DURATION)),
    x: 0.5, y: 0.5, size: 0.3, opacity: 1, preset: "none", strength: 0.5, backdrop: false, keyframes: {},
  };
  return { timeline: { ...tl, overlays: [...(tl.overlays ?? []), ov] }, id: ov.id };
}

/** Phase 23: an intro card — a picture on a black frame that fades in, holds, and fades out. */
export function addIntroCard(tl: Timeline, asset: string, at: number, duration = 4): OpResult & { id?: string } {
  const len = Math.max(duration, 1.5);
  const r = addOverlay(tl, asset, at, len);
  if (r.error || !r.id) return r;
  const fade = Math.min(0.5, len / 4);
  const keyed = updateOverlay(r.timeline!, r.id, { backdrop: true, size: 0.4 });
  if (keyed.error) return keyed;
  let next = keyed.timeline!;
  for (const [u, v] of [[0, 0], [fade, 1], [len - fade, 1], [len, 0]] as [number, number][]) {
    const k = setOverlayKey(next, r.id, "opacity", u, v, "ease");
    if (k.error) return k;
    next = k.timeline!;
  }
  return { timeline: next, id: r.id };
}

export function updateOverlay(tl: Timeline, id: string,
  patch: Partial<Pick<ImageOverlay, "label" | "start" | "duration" | "x" | "y" | "size" | "opacity" | "preset" | "strength" | "backdrop">>): OpResult {
  const cur = (tl.overlays ?? []).find((o) => o.id === id);
  if (!cur) return { error: "Picture not found" };
  const n: ImageOverlay = { ...cur, ...patch };
  n.label = (n.label ?? "").slice(0, 60);
  n.start = round(Math.max(0, n.start));
  n.duration = round(clamp(n.duration, ...OV_DURATION));
  n.x = clamp(n.x, 0, 1);
  n.y = clamp(n.y, 0, 1);
  n.size = clamp(n.size, 0.03, 1);
  n.opacity = clamp(n.opacity, 0, 1);
  n.strength = clamp(n.strength, 0, 1);
  n.backdrop = !!n.backdrop;
  if (!(OVERLAY_PRESETS as readonly string[]).includes(n.preset)) return { error: "Unknown motion preset" };
  return { timeline: { ...tl, overlays: (tl.overlays ?? []).map((o) => (o.id === id ? n : o)) } };
}

export function removeOverlay(tl: Timeline, id: string): OpResult {
  return { timeline: { ...tl, overlays: (tl.overlays ?? []).filter((o) => o.id !== id) } };
}

/** Put (or move) a keyframe for one property at local time u. */
export function setOverlayKey(tl: Timeline, id: string, prop: OverlayProp, u: number, v: number,
  ease: Keyframe["ease"] = "linear"): OpResult {
  const cur = (tl.overlays ?? []).find((o) => o.id === id);
  if (!cur) return { error: "Picture not found" };
  const [lo, hi] = OV_LIMITS[prop];
  if (!(v >= lo && v <= hi)) return { error: `${prop} must be between ${lo} and ${hi}` };
  const t = round(Math.max(0, Math.min(cur.duration, u)));
  const others = (cur.keyframes[prop] ?? []).filter((k) => Math.abs(k.t - t) > 0.005);
  const list = [...others, { t, v: round(v), ease }].sort((a, b) => a.t - b.t);
  if (list.length > OV_MAX_KEYFRAMES) return { error: `At most ${OV_MAX_KEYFRAMES} keyframes per property` };
  const keyframes = { ...cur.keyframes, [prop]: list };
  return { timeline: { ...tl, overlays: (tl.overlays ?? []).map((o) => (o.id === id ? { ...o, keyframes } : o)) } };
}

export function removeOverlayKey(tl: Timeline, id: string, prop: OverlayProp, t: number): OpResult {
  const cur = (tl.overlays ?? []).find((o) => o.id === id);
  if (!cur) return { error: "Picture not found" };
  const rest = (cur.keyframes[prop] ?? []).filter((k) => Math.abs(k.t - t) > 0.005);
  const keyframes = { ...cur.keyframes };
  if (rest.length) keyframes[prop] = rest; else delete keyframes[prop];
  return { timeline: { ...tl, overlays: (tl.overlays ?? []).map((o) => (o.id === id ? { ...o, keyframes } : o)) } };
}
