// Phase 23: picture overlays — the editor's pose rules match the backend, and the edits keep the timeline valid.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addIntroCard, addOverlay, overlayEnd, poseAt, presetOffset, removeOverlay, removeOverlayKey, setOverlayKey, updateOverlay, valueAt } from "./imageov";
import type { ImageOverlay, Timeline } from "./types";

const id = (n: number) => n.toString(16).padStart(32, "0");
const empty = (): Timeline => ({ tracks: [
  { id: id(10), kind: "video", name: "V1", muted: false, hidden: false, locked: false, clips: [] },
  { id: id(12), kind: "audio", name: "A1", muted: false, hidden: false, locked: false, clips: [] },
] });
const ok = (r: any): Timeline => { assert.equal(r.error, undefined, r.error); return r.timeline; };
const base = (over: Partial<ImageOverlay> = {}): ImageOverlay => ({
  id: id(1), asset: id(2), label: "", start: 1, duration: 3, x: 0.5, y: 0.5, size: 0.3, opacity: 1,
  preset: "none", strength: 0.5, keyframes: {}, ...over,
});

test("the shared pose vectors match the backend (imageov_vectors.json)", () => {
  const vec = JSON.parse(readFileSync(new URL("../../../backend/tests/data/imageov_vectors.json", import.meta.url), "utf8"));
  for (const c of vec.cases) {
    const ov = base({ ...c.overlay, id: id(1), asset: id(2) });
    for (const pt of c.points) {
      const got = poseAt(ov, pt.u);
      for (const k of ["x", "y", "scale", "opacity"] as const) {
        assert.ok(Math.abs(got[k] - pt[k]) < 1e-6, `${c.overlay.preset} u=${pt.u} ${k}: ${got[k]} vs ${pt[k]}`);
      }
    }
  }
});

test("keyframe values interpolate like the backend (linear, ease, hold)", () => {
  const kfs = [{ t: 0, v: 0, ease: "linear" as const }, { t: 2, v: 10 }];
  assert.equal(valueAt(kfs, 1, 5), 5);
  assert.equal(valueAt(kfs, 5, 5), 10);
  assert.equal(valueAt(undefined, 1, 0.3), 0.3);
  const hold = [{ t: 0, v: 1, ease: "hold" as const }, { t: 2, v: 9 }];
  assert.equal(valueAt(hold, 1.9, 0), 1);
  const ease = [{ t: 0, v: 0, ease: "ease" as const }, { t: 1, v: 1 }];
  assert.ok(Math.abs(valueAt(ease, 0.5, 0) - 0.5) < 1e-9);
});

test("presets move the picture the way the design says", () => {
  const slide = base({ preset: "slide_left", strength: 0.5, x: 0.5 });
  assert.ok(Math.abs(poseAt(slide, 0).x - 0) < 1e-9);
  assert.ok(Math.abs(poseAt(slide, 0.5).x - 0.5) < 1e-9);
  assert.ok(presetOffset(base({ preset: "slide_up" }), 0)[1] > 0);      // slides up: starts below
  const z = base({ preset: "zoom", strength: 1 });
  assert.ok(Math.abs(poseAt(z, 2).scale - 1.6) < 1e-9);
  const k = base({ preset: "kenburns", strength: 1 });
  assert.ok(Math.abs(poseAt(k, k.duration).scale - 1.3) < 1e-9);
  assert.ok(Math.abs(poseAt(base({ preset: "bounce" }), 3).y - 0.5) < 1e-9); // back on the base pose
});

test("add, edit and remove a picture", () => {
  const tl = ok(addOverlay(empty(), id(9), 2.5, 4));
  const ov = tl.overlays![0];
  assert.equal(ov.start, 2.5);
  assert.equal(ov.duration, 4);
  assert.equal(overlayEnd(ov), 6.5);
  assert.ok(addOverlay(empty(), "", 0).error);
  const r = updateOverlay(tl, ov.id, { preset: "shake", size: 2, opacity: 3, x: -1, strength: 0.9 });
  const u = r.timeline!.overlays![0];
  assert.equal(u.preset, "shake");
  assert.equal(u.size, 1);
  assert.equal(u.opacity, 1);
  assert.equal(u.x, 0);
  assert.ok(updateOverlay(tl, ov.id, { preset: "spin" as any }).error);
  assert.equal(removeOverlay(r.timeline!, ov.id).timeline!.overlays!.length, 0);
});

test("keyframes are kept in time order, replaced at the same moment, and removable", () => {
  let tl = ok(addOverlay(empty(), id(9), 0, 4));
  const oid = tl.overlays![0].id;
  tl = ok(setOverlayKey(tl, oid, "x", 2, 0.8));
  tl = ok(setOverlayKey(tl, oid, "x", 0, 0.2));
  tl = ok(setOverlayKey(tl, oid, "x", 2.001, 0.9));     // same moment as the 2 s key: replaces it
  const xs = tl.overlays![0].keyframes.x!;
  assert.deepEqual(xs.map((k) => k.t), [0, 2]);
  assert.equal(xs[1].v, 0.9);
  assert.ok(setOverlayKey(tl, oid, "x", 1, 3).error);     // x is a frame fraction
  assert.ok(setOverlayKey(tl, oid, "opacity", 1, 1.5).error);
  tl = ok(removeOverlayKey(tl, oid, "x", 0));
  assert.equal(tl.overlays![0].keyframes.x!.length, 1);
  tl = ok(removeOverlayKey(tl, oid, "x", 2));
  assert.equal(tl.overlays![0].keyframes.x, undefined);
});

test("an intro card puts a black backdrop behind the picture and fades both in and out", () => {
  const r = addIntroCard(empty(), id(9), 2, 4);
  assert.equal(r.error, undefined, r.error);
  const ov = r.timeline!.overlays![0];
  assert.equal(ov.backdrop, true);
  assert.deepEqual(ov.keyframes.opacity!.map((k) => k.t), [0, 0.5, 3.5, 4]);
  assert.deepEqual(ov.keyframes.opacity!.map((k) => k.v), [0, 1, 1, 0]);
  assert.equal(poseAt(ov, 0).opacity, 0);
  assert.equal(poseAt(ov, 2).opacity, 1);
  assert.equal(poseAt(ov, 4).opacity, 0);
  assert.ok(addIntroCard(empty(), "", 0).error);
});
