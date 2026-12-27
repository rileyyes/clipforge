// Phase 23: picture overlays — the editor's pose rules match the backend, and the edits keep the timeline valid.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clampCurve, feelOf } from "./curves";
import { addMedia, addTitle, cutRanges, deleteClips, moveClip, splitAt } from "./ops";
import { addIntroCard, addOverlay, frameAt, overlayEnd, setOverlayEase, poseAt, presetOffset, removeOverlay, removeOverlayKey, setOverlayKey, updateOverlay, valueAt } from "./imageov";
import type { ImageOverlay, MediaAsset, Timeline } from "./types";

const id = (n: number) => n.toString(16).padStart(32, "0");
const empty = (): Timeline => ({ tracks: [
  { id: id(10), kind: "video", name: "V1", muted: false, hidden: false, locked: false, clips: [] },
  { id: id(12), kind: "audio", name: "A1", muted: false, hidden: false, locked: false, clips: [] },
] });
const MEDIA = { id: id(77), original_name: "a.mp4", duration: 20, has_video: true, has_audio: true, kind: "video", width: 1920, height: 1080, fps: 30 } as unknown as MediaAsset;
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
      for (const k of ["x", "y", "scale", "opacity", "rotation"] as const) {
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

test("an intro card holds the video back, brings its sound and fades", () => {
  let tl = ok(addMedia(empty(), MEDIA, 0));
  tl = ok(addTitle(tl, "big_title", 6));
  const r = addIntroCard(tl, id(9), 0, { duration: 4 });
  assert.equal(r.error, undefined, r.error);
  const ov = r.timeline!.overlays![0];
  assert.deepEqual([ov.start, ov.duration, ov.backdrop, ov.sound], [0, 4, true, "boom"]);
  assert.ok(r.timeline!.tracks.flatMap((t) => t.clips).every((c) => c.start === 4));           // the video waits
  assert.equal(r.timeline!.titles![0].start, 10);
  assert.deepEqual(ov.keyframes.opacity!.map((k) => k.t), [0, 0.5, 3.5, 4]);
  assert.equal(poseAt(ov, 0).opacity, 0);
  assert.equal(poseAt(ov, 2).opacity, 1);
  assert.ok(addIntroCard(empty(), "", 0).error);
});

test("an intro card in the middle splits the video there; a hard cut has no fade; covering moves nothing", () => {
  const tl = ok(addMedia(empty(), MEDIA, 0));
  const cut = ok(addIntroCard(tl, id(9), 5, { duration: 2, style: "cut", sound: null }));
  const v = cut.tracks[0].clips;
  assert.deepEqual(v.map((c) => c.start), [0, 7]);
  assert.ok(Math.abs(v[0].source_out - 5) < 1e-6 && Math.abs(v[1].source_in - 5) < 1e-6);      // nothing lost
  assert.deepEqual(cut.overlays![0].keyframes, {});
  assert.equal(poseAt(cut.overlays![0], 0).opacity, 1);
  const over = ok(addIntroCard(tl, id(9), 5, { makeRoom: false }));
  assert.deepEqual(over.tracks, tl.tracks);
  const locked = { ...tl, tracks: tl.tracks.map((t) => ({ ...t, locked: true })) };
  assert.ok(addIntroCard(locked, id(9), 5).error);
});

test("pictures follow the video: cuts, ripple deletes and moved clips", () => {
  let tl = ok(addMedia(empty(), MEDIA, 0));
  tl = ok(addOverlay(tl, id(9), 12, 3));
  assert.equal(ok(cutRanges(tl, [[2, 6]])).overlays![0].start, 8);
  assert.equal(ok(cutRanges(tl, [[10, 13]])).overlays![0].start, 10);      // inside the cut: starts where the cut was
  const sp = ok(splitAt(tl, tl.tracks.flatMap((t) => t.clips.map((c) => c.id)), 10));
  const first = sp.tracks[0].clips[0].id, second = sp.tracks[0].clips[1].id;
  assert.equal(ok(deleteClips(sp, [first], true)).overlays![0].start, 2);
  assert.equal(ok(moveClip(sp, second, 14)).overlays![0].start, 16);
});

test("drawn curves: overshoot, jump, and the same sampling as the export", () => {
  const over = [{ t: 0, v: 0, ease: "curve" as const, curve: [0.34, 1.56, 0.64, 1] as [number, number, number, number] }, { t: 1, v: 1 }];
  assert.ok(Math.max(...Array.from({ length: 50 }, (_, i) => valueAt(over, i / 50, 0))) > 1.05);
  assert.equal(valueAt(over, 1, 0), 1);
  assert.equal(feelOf(over[0]), "over");
  assert.equal(feelOf({ t: 0, v: 0, ease: "curve", curve: [0.1, 0.2, 0.3, 0.4] }), "custom");
  assert.deepEqual(clampCurve([-1, 5, 3, -9]), [0, 2, 1, -1]);
  let tl = ok(addOverlay(empty(), id(9), 0, 4));
  const oid = tl.overlays![0].id;
  tl = ok(setOverlayKey(tl, oid, "x", 0, 0.2)); tl = ok(setOverlayKey(tl, oid, "x", 2, 0.8));
  tl = ok(setOverlayEase(tl, oid, "x", 0, "curve", [0, 0.55, 0.45, 1]));
  tl = ok(setOverlayKey(tl, oid, "x", 0, 0.3));                            // a new value keeps the curve
  assert.deepEqual(tl.overlays![0].keyframes.x![0].curve, [0, 0.55, 0.45, 1]);
  tl = ok(setOverlayEase(tl, oid, "x", 0, "linear"));
  assert.equal(tl.overlays![0].keyframes.x![0].curve, undefined);
});

test("which GIF frame shows (it loops)", () => {
  const m = { frames: 3, ends: [0.4, 0.8, 1.2], total: 1.2, cols: 3, rows: 1, w: 10, h: 10 };
  assert.deepEqual([0, 0.39, 0.41, 1.19, 1.21, 3.9].map((u) => frameAt(m, u)), [0, 0, 1, 2, 0, 0]);
});
