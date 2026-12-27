// Phase 23: picture overlays — motion presets, Ken Burns and keyframes.
// Mirrors backend/app/imageov.py (pose_at, preset_py) and look.value_at. The shared vectors in
// backend/tests/data/imageov_vectors.json are checked by both test suites, so the two can't drift.
import { valueAt } from "./curves";
import { clipEnd, newId, splitAt, type OpResult } from "./ops";
import { rippleInsert } from "./pro";
import { OVERLAY_PRESETS, type ImageOverlay, type Keyframe, type OverlayPreset, type OverlayProp, type Sound, type Timeline } from "./types";

export const OV_LIMITS: Record<OverlayProp, [number, number]> = {
  x: [-0.5, 1.5], y: [-0.5, 1.5], scale: [0.02, 5], opacity: [0, 1], rotation: [-3600, 3600],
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

export { valueAt };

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
export function poseAt(ov: ImageOverlay, u: number): { x: number; y: number; scale: number; opacity: number; rotation: number } {
  const [dx, dy, mult] = presetOffset(ov, u);
  const k = ov.keyframes;
  return {
    x: valueAt(k.x, u, ov.x) + dx,
    y: valueAt(k.y, u, ov.y) + dy,
    scale: valueAt(k.scale, u, 1) * mult,
    // a drawn curve may overshoot: never more than solid, never less than invisible
    opacity: clamp(valueAt(k.opacity, u, ov.opacity), 0, 1),
    rotation: valueAt(k.rotation, u, ov.rotation ?? 0),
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
    x: 0.5, y: 0.5, size: 0.3, opacity: 1, preset: "none", strength: 0.5, backdrop: false,
    rotation: 0, animate: true, sound: null, sound_volume: 0.8, keyframes: {},
  };
  return { timeline: { ...tl, overlays: [...(tl.overlays ?? []), ov] }, id: ov.id };
}

export interface IntroOptions {
  duration: number;
  /** "fade": fades in and out · "cut": appears at once, cuts to the video */
  style: "fade" | "cut";
  sound: Sound | null;
  /** true: the video starts after the card · false: the card covers the video */
  makeRoom: boolean;
}
export const INTRO_DEFAULTS: IntroOptions = { duration: 3, style: "fade", sound: "boom", makeRoom: true };

/** An intro card — a picture on a full black frame, with an optional sound (Phase 23, 24). */
export function addIntroCard(tl: Timeline, asset: string, at: number, o: Partial<IntroOptions> = {}): OpResult & { id?: string } {
  const opt = { ...INTRO_DEFAULTS, ...o };
  if (!asset) return { error: "Pick a picture first" };
  const len = clamp(opt.duration, 1, 30);
  let base = tl;
  if (opt.makeRoom) {
    // inside a clip there's nowhere to put it without cutting: split there first
    const under = tl.tracks.filter((t) => !(t.kind === "audio" && t.role === "music")).flatMap((t) =>
      t.clips.filter((c) => at > c.start + 0.05 && at < clipEnd(c) - 0.05).map((c) => ({ c, t })));
    const locked = under.find((x) => x.t.locked);
    if (locked) return { error: `Track ${locked.t.name} is locked` };
    if (under.length) {
      const r = splitAt(tl, under.map((x) => x.c.id), at);
      if (r.error !== undefined) return r;
      base = r.timeline;
    }
    base = rippleInsert(base, at, len);
  }
  const r = addOverlay(base, asset, at, len);
  if (r.error || !r.id) return r;
  const set = updateOverlay(r.timeline!, r.id, { backdrop: true, size: 0.45, label: "Intro card", sound: opt.sound, sound_volume: 0.9 });
  if (set.error !== undefined) return set;
  let next = set.timeline;
  if (opt.style === "fade") {
    const fade = Math.min(0.5, len / 4);
    for (const [u, v] of [[0, 0], [fade, 1], [len - fade, 1], [len, 0]] as [number, number][]) {
      const k = setOverlayKey(next, r.id, "opacity", u, v, "ease");
      if (k.error !== undefined) return k;
      next = k.timeline;
    }
  }
  return { timeline: next, id: r.id };
}

/** Which frame of an animated picture shows u seconds in (fximages.frame_at). */
export interface Anim { frames: number; ends: number[]; total: number; cols: number; rows: number; w: number; h: number }
export function frameAt(m: Anim, u: number): number {
  const t = (Math.max(0, u) % m.total) + 1e-9;
  let lo = 0, hi = m.ends.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (m.ends[mid] <= t) lo = mid + 1; else hi = mid; }
  return Math.min(m.frames - 1, lo);
}

export function updateOverlay(tl: Timeline, id: string,
  patch: Partial<Pick<ImageOverlay, "label" | "start" | "duration" | "x" | "y" | "size" | "opacity" | "preset" | "strength" | "backdrop" | "rotation" | "animate" | "sound" | "sound_volume">>): OpResult {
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
  n.rotation = clamp(n.rotation ?? 0, -360, 360);
  n.sound_volume = clamp(n.sound_volume ?? 0.8, 0, 2);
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
  // setting a new value on a key keeps the way it moves on
  const old = (cur.keyframes[prop] ?? []).find((k) => Math.abs(k.t - t) <= 0.005);
  const list = [...others, { t, ...(old ?? { ease }), v: round(v) }].sort((a, b) => a.t - b.t);
  if (list.length > OV_MAX_KEYFRAMES) return { error: `At most ${OV_MAX_KEYFRAMES} keyframes per property` };
  const keyframes = { ...cur.keyframes, [prop]: list };
  return { timeline: { ...tl, overlays: (tl.overlays ?? []).map((o) => (o.id === id ? { ...o, keyframes } : o)) } };
}

/** How the picture moves on from one keyframe (a ready-made feel or a drawn curve). */
export function setOverlayEase(tl: Timeline, id: string, prop: OverlayProp, t: number, ease: Keyframe["ease"], curve?: Keyframe["curve"]): OpResult {
  const cur = (tl.overlays ?? []).find((o) => o.id === id);
  if (!cur) return { error: "Picture not found" };
  const list = (cur.keyframes[prop] ?? []).map((k) => (Math.abs(k.t - t) <= 0.005
    ? { t: k.t, v: k.v, ease, ...(ease === "curve" && curve ? { curve } : {}) } : k));
  return { timeline: { ...tl, overlays: tl.overlays!.map((o) => (o.id === id ? { ...o, keyframes: { ...o.keyframes, [prop]: list } } : o)) } };
}

export function duplicateOverlay(tl: Timeline, id: string): OpResult & { id?: string } {
  const cur = (tl.overlays ?? []).find((o) => o.id === id);
  if (!cur) return { error: "Picture not found" };
  if (tl.overlays!.length >= OV_MAX_COUNT) return { error: `Up to ${OV_MAX_COUNT} pictures` };
  const n = { ...cur, id: newId(), start: round(cur.start + cur.duration) };
  return { timeline: { ...tl, overlays: [...tl.overlays!, n] }, id: n.id };
}

export function removeOverlayKey(tl: Timeline, id: string, prop: OverlayProp, t: number): OpResult {
  const cur = (tl.overlays ?? []).find((o) => o.id === id);
  if (!cur) return { error: "Picture not found" };
  const rest = (cur.keyframes[prop] ?? []).filter((k) => Math.abs(k.t - t) > 0.005);
  const keyframes = { ...cur.keyframes };
  if (rest.length) keyframes[prop] = rest; else delete keyframes[prop];
  return { timeline: { ...tl, overlays: (tl.overlays ?? []).map((o) => (o.id === id ? { ...o, keyframes } : o)) } };
}
