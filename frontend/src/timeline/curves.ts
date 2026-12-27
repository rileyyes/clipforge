// Phase 24: motion curves. The same maths as backend/app/look.py (bezier, expand): a drawn curve
// plays as CURVE_STEPS straight pieces, so the preview and the export move alike.
import type { Keyframe } from "./types";

export type Curve = [number, number, number, number];
export const CURVE_STEPS = 16;

/** CSS cubic-bezier(x1, y1, x2, y2) at progress p (0..1). */
export function bezier(c: Curve, p: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const [x1, y1, x2, y2] = c;
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) {
    const s = (lo + hi) / 2;
    if (3 * (1 - s) ** 2 * s * x1 + 3 * (1 - s) * s * s * x2 + s ** 3 < p) lo = s; else hi = s;
  }
  const s = (lo + hi) / 2;
  return 3 * (1 - s) ** 2 * s * y1 + 3 * (1 - s) * s * s * y2 + s ** 3;
}

/** Progress 0..1 between two keyframes after easing. */
export function easeAt(k: Keyframe, p: number): number {
  switch (k.ease ?? "linear") {
    case "hold": return 0;
    case "ease": return p * p * (3 - 2 * p);
    case "curve": {
      if (!k.curve) return p;
      const i = Math.min(CURVE_STEPS - 1, Math.floor(p * CURVE_STEPS)), f = p * CURVE_STEPS - i;
      const a = bezier(k.curve, i / CURVE_STEPS), b = bezier(k.curve, (i + 1) / CURVE_STEPS);
      return a + (b - a) * f;
    }
    default: return p;
  }
}

export function valueAt(kfs: Keyframe[] | undefined, t: number, dflt: number): number {
  if (!kfs || !kfs.length) return dflt;
  if (t <= kfs[0].t) return kfs[0].v;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i], b = kfs[i + 1];
    if (t < b.t) return a.v + (b.v - a.v) * easeAt(a, (t - a.t) / (b.t - a.t));
  }
  return kfs[kfs.length - 1].v;
}

/** Ready-made feels, in the order the picker shows them. */
export const FEELS: { id: string; name: string; hint: string; ease: Keyframe["ease"]; curve?: Curve }[] = [
  { id: "linear", name: "Steady", hint: "Same speed all the way", ease: "linear" },
  { id: "ease", name: "Smooth", hint: "Starts and stops gently", ease: "ease" },
  { id: "in", name: "Speed up", hint: "Starts slowly, arrives fast", ease: "curve", curve: [0.55, 0, 1, 0.45] },
  { id: "out", name: "Slow down", hint: "Shoots off, settles gently", ease: "curve", curve: [0, 0.55, 0.45, 1] },
  { id: "over", name: "Overshoot", hint: "Goes a little past, then settles", ease: "curve", curve: [0.34, 1.56, 0.64, 1] },
  { id: "windup", name: "Wind up", hint: "Pulls back first, then goes", ease: "curve", curve: [0.36, -0.4, 0.66, 0.6] },
  { id: "hold", name: "Jump", hint: "Stays put, then jumps", ease: "hold" },
];

export function feelOf(k: Keyframe): string {
  const ease = k.ease ?? "linear";
  if (ease !== "curve") return ease;
  return FEELS.find((f) => f.curve && k.curve && f.curve.every((v, i) => Math.abs(v - k.curve![i]) < 0.005))?.id ?? "custom";
}

export const clampCurve = (c: number[]): Curve => {
  const r = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v)) * 1000) / 1000;
  return [r(c[0], 0, 1), r(c[1], -1, 2), r(c[2], 0, 1), r(c[3], -1, 2)];
};
