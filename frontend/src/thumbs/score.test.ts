import { test } from "node:test";
import assert from "node:assert/strict";
import { fitTextBox, makeImage, makeShape, makeText, type Design, type TextLayer } from "./model";
import { clutter, contrast, scoreDesign, textContrast, type Pixels } from "./score";

const flat = (r: number, g: number, b: number): Pixels => { const data = new Uint8ClampedArray(160 * 90 * 4); for (let i = 0; i < data.length; i += 4) data.set([r, g, b, 255], i); return { w: 160, h: 90, data }; };
const design = (layers: any[]): Design => ({ id: "a", name: "T", width: 1280, height: 720, background: "#000000", layers, concept: null, generations: [], edit_revision: 0, timeline_fingerprint: "", timeline_coverage: [], created_at: "", updated_at: "" });
const good = { brightness: 120, colorfulness: 60, faces: [[0.5, 0.1, 0.3, 0.3]] as [number, number, number, number][] };
const pts = (s: ReturnType<typeof scoreDesign>, id: string) => { const c = s.checks.find((x) => x.id === id)!; return c.points / c.max; };

test("a bold, simple design scores high; every check adds up", () => {
  const s = scoreDesign(design([makeImage("x", "bg"), fitTextBox(makeText("NO WAY"))]), flat(30, 60, 120), good);
  assert.ok(s.total >= 90, JSON.stringify(s));
  assert.equal(s.checks.reduce((n, c) => n + c.max, 0), 100);
});

test("small text is caught and the fix really fixes it", () => {
  const t = fitTextBox({ ...makeText("tiny words"), font_size: 40 });
  const d = design([t]);
  const s = scoreDesign(d, flat(30, 30, 30), good);
  assert.ok(pts(s, "size") < 0.2);
  const r = s.checks.find((c) => c.id === "size")!.fix!.run(d);
  assert.equal(r.error, undefined);
  const s2 = scoreDesign(r.design!, flat(30, 30, 30), good);
  assert.ok(pts(s2, "size") >= 0.95 && s2.total > s.total);
  const l = r.design!.layers[0];
  assert.ok(l.x >= 0 && l.y >= 0 && l.x + l.w <= 1280 + 1);
});

test("text that blends in is caught, and an outline fixes it", () => {
  const t: TextLayer = { ...makeText("HELLO"), color: "#ffffff", stroke_width: 0 };
  const d = design([t]);
  assert.ok(textContrast(d, t, flat(235, 235, 235)) < 1.6);
  assert.ok(textContrast(d, t, flat(10, 10, 10)) > 15);
  const s = scoreDesign(d, flat(235, 235, 235), good);
  assert.ok(pts(s, "contrast") < 0.2);
  const r = s.checks.find((c) => c.id === "contrast")!.fix!.run(d);
  assert.ok(pts(scoreDesign(r.design!, flat(235, 235, 235), good), "contrast") > 0.95);
});

test("things under the time badge are moved out", () => {
  const sh = { ...makeShape("arrow"), x: 1000, y: 610, w: 260, h: 100 };
  const d = design([sh]);
  const s = scoreDesign(d, flat(30, 60, 120), good);
  assert.equal(pts(s, "corner"), 0);
  assert.equal(pts(scoreDesign(s.checks.find((c) => c.id === "corner")!.fix!.run(d).design!, flat(30, 60, 120), good), "corner"), 1);
});

test("dull, dark, wordy and busy each cost points, with a picture fix", () => {
  const img = makeImage("x", "bg");
  const s = scoreDesign(design([img, makeText("this has far too many words for one thumbnail")]), flat(8, 8, 8), { brightness: 12, colorfulness: 5, faces: [] });
  for (const id of ["words", "colour", "light"]) assert.ok(pts(s, id) < 0.4, id);
  const r = s.checks.find((c) => c.id === "colour")!.fix!.run(design([img]));
  assert.equal((r.design!.layers[0] as any).filters.saturation, 135);
  const noise = { w: 160, h: 90, data: Uint8ClampedArray.from({ length: 160 * 90 * 4 }, (_, i) => (i * 7919) % 256) };
  assert.ok(clutter(noise) > 0.6 && clutter(flat(9, 9, 9)) === 0);
  assert.equal(Math.round(contrast(1, 0)), 21);
});
