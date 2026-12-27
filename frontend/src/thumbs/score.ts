// Phase 24: how well a thumbnail works, from things that can be measured on the finished picture.
// Every point has a reason, and most have a one-click fix. It can't judge taste or whether the
// idea is good, and says so in the UI.
import { fitTextBox, updateLayer, type Design, type Layer, type Result, type TextLayer } from "./model";

/** What the server sees in the finished picture (fractions of the width). */
export interface Look { brightness: number; colorfulness: number; faces: [number, number, number, number][] }
export interface Pixels { w: number; h: number; data: ArrayLike<number> }   // RGBA of the finished picture, small
export interface Check { id: string; name: string; points: number; max: number; say: string; fix?: { label: string; run: (d: Design) => Result } }
export interface Score { total: number; verdict: string; checks: Check[] }

const SIDEBAR = 168 / 1280;                                   // how small it gets beside a video
const TIME = { x: 0.86, y: 0.86 };                            // YouTube's length badge covers this corner
const lum = (r: number, g: number, b: number) => {
  const f = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const hex = (c: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number];
export const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const texts = (d: Design) => d.layers.filter((l): l is TextLayer => l.type === "text" && !l.hidden && l.opacity > 0.2 && !!l.text.trim());
const overTime = (d: Design, l: Layer) => l.x + l.w > d.width * TIME.x && l.y + l.h > d.height * TIME.y;

/** Contrast between a text's colour and what's right around it (its outline, or the picture). */
export function textContrast(d: Design, t: TextLayer, px: Pixels): number {
  const fill = lum(...hex(t.color));
  if (t.stroke_width >= Math.max(3, t.font_size * 0.04)) return contrast(fill, lum(...hex(t.stroke_color)));
  const vals: number[] = [];
  const kx = px.w / d.width, ky = px.h / d.height;
  for (let y = Math.max(0, Math.floor(t.y * ky)); y < Math.min(px.h, (t.y + t.h) * ky); y++)
    for (let x = Math.max(0, Math.floor(t.x * kx)); x < Math.min(px.w, (t.x + t.w) * kx); x++) {
      const i = (y * px.w + x) * 4;
      vals.push(lum(px.data[i], px.data[i + 1], px.data[i + 2]));
    }
  if (!vals.length) return 21;
  // the background is the picture's part that isn't the text itself
  const back = vals.filter((v) => contrast(v, fill) > 1.35).sort((a, b) => contrast(a, fill) - contrast(b, fill));
  return back.length < vals.length * 0.12 ? 1.2 : contrast(fill, back[Math.floor(back.length * 0.35)]);
}

/** Share of the small picture that is busy edges (0..1). */
export function clutter(px: Pixels): number {
  let n = 0, tot = 0;
  const g = (x: number, y: number) => { const i = (y * px.w + x) * 4; return 0.3 * px.data[i] + 0.59 * px.data[i + 1] + 0.11 * px.data[i + 2]; };
  for (let y = 0; y < px.h - 1; y++) for (let x = 0; x < px.w - 1; x++) {
    tot++;
    if (Math.abs(g(x + 1, y) - g(x, y)) + Math.abs(g(x, y + 1) - g(x, y)) > 46) n++;
  }
  return tot ? n / tot : 0;
}

export function scoreDesign(d: Design, px: Pixels, look: Look | null): Score {
  const ts = texts(d);
  const checks: Check[] = [];
  const add = (id: string, name: string, max: number, frac: number, say: string, fix?: Check["fix"]) =>
    checks.push({ id, name, max, points: Math.round(max * Math.max(0, Math.min(1, frac))), say, ...(fix && frac < 0.95 ? { fix } : {}) });

  // ---- words you can read on a phone
  if (ts.length) {
    const small = ts.reduce((a, b) => (a.font_size < b.font_size ? a : b));
    const at = small.font_size * SIDEBAR;
    const need = Math.ceil(13 / SIDEBAR);
    add("size", "Readable when small", 25, (at - 6) / 7,
      at >= 12.9 ? "The words stay readable beside other videos." : `“${small.text.replace(/\n/g, " ").slice(0, 24)}” shrinks to ${at.toFixed(0)} pixels tall beside other videos.`,
      { label: "Make it bigger", run: (dd) => {
        const t = dd.layers.find((l) => l.id === small.id) as TextLayer | undefined;
        if (!t) return { error: "That text is gone" };
        const big = fitTextBox({ ...t, font_size: Math.min(need, 600) });
        const x = Math.max(24, Math.min(big.x, dd.width - big.w - 24)), y = Math.max(20, Math.min(big.y, dd.height - big.h - 20));
        return updateLayer(dd, t.id, { ...big, x, y } as Partial<Layer>);
      } });
    const worst = ts.map((t) => ({ t, c: textContrast(d, t, px) })).sort((a, b) => a.c - b.c)[0];
    const light = lum(...hex(worst.t.color)) > 0.35;
    add("contrast", "Words stand out", 20, (worst.c - 1.5) / 5.5, worst.c >= 6.7 ? "Strong contrast between the words and the picture." : `“${worst.t.text.replace(/\n/g, " ").slice(0, 24)}” blends into what's behind it.`,
      { label: `Add a ${light ? "dark" : "light"} outline`, run: (dd) => updateLayer(dd, worst.t.id,
        { stroke_color: light ? "#000000" : "#ffffff", stroke_width: Math.max(8, Math.round(worst.t.font_size * 0.09)) } as Partial<Layer>) });
    const words = ts.reduce((n, t) => n + t.text.trim().split(/\s+/).length, 0);
    add("words", "Few words", 10, words <= 5 ? 1 : 1 - (words - 5) / 6, words <= 5 ? `${words} word${words === 1 ? "" : "s"}: quick to take in.` : `${words} words is a lot for a glance. Aim for five or fewer; the title says the rest.`);
  } else {
    add("size", "Readable when small", 25, 0.7, "No words. That can work when the picture tells the story by itself.");
    add("contrast", "Words stand out", 20, 0.7, "No words to read.");
    add("words", "Few words", 10, 1, "No words.");
  }

  // ---- the corner YouTube covers
  const hidden = d.layers.filter((l) => !l.hidden && (l.type === "text" || (l.type === "shape" && l.role === "element")) && overTime(d, l));
  add("corner", "Clear of the time badge", 10, hidden.length ? 0 : 1, hidden.length ? `YouTube puts the video's length over the bottom-right corner, on top of “${(hidden[0] as TextLayer).text?.slice(0, 20) ?? hidden[0].name}”.`
    : "Nothing important is under YouTube's time badge.",
    { label: "Move it out", run: (dd) => {
      let cur = dd;
      for (const h of hidden) {
        const up = d.height * TIME.y - 12 - (h.y + h.h), left = d.width * TIME.x - 12 - (h.x + h.w);
        const r = updateLayer(cur, h.id, Math.abs(up) < Math.abs(left) || h.x + left < 0 ? { y: Math.max(0, h.y + up) } : { x: Math.max(0, h.x + left) });
        if (r.error !== undefined) return r;
        cur = r.design;
      }
      return { design: cur };
    } });

  // ---- something to look at
  if (look) {
    const face = look.faces.length ? Math.max(...look.faces.map((f) => f[3] / (d.height / d.width))) : 0;
    add("subject", "A clear subject", 15, face ? 0.55 + face * 1.5 : 0.55, face >= 0.3 ? "A face, big enough to read the expression." : face ? "There's a face, but it's small. Bigger faces are easier to notice."
      : "No face found. If someone's in the video, a close-up with a clear expression usually helps (Cut out subject can do that).");
    const main = [...d.layers].filter((l) => l.type === "image" && !l.hidden && !l.locked).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    const fixLook = (patch: Partial<{ brightness: number; contrast: number; saturation: number }>, label: string): Check["fix"] => (main ? {
      label, run: (dd) => { const l = dd.layers.find((x) => x.id === main.id); return l && l.type === "image" ? updateLayer(dd, l.id, { filters: { ...l.filters, ...patch } } as Partial<Layer>) : { error: "Picture not found" }; } } : undefined);
    const f = main && main.type === "image" ? main.filters : { brightness: 100, contrast: 100, saturation: 100, blur: 0 };
    add("colour", "Colour that pops", 10, look.colorfulness / 45, look.colorfulness >= 43 ? "Lively colour." : "The colours are muted, so it may sink into the page.",
      fixLook({ saturation: Math.min(200, f.saturation + 35), contrast: Math.min(200, f.contrast + 10) }, "Boost the colour"));
    const dark = look.brightness < 70, bright = look.brightness > 195;
    add("light", "Good brightness", 5, dark ? look.brightness / 70 : bright ? (255 - look.brightness) / 60 : 1, dark ? "It's quite dark. On a phone outdoors, dark thumbnails disappear." : bright ? "It's very bright and washed out." : "Neither too dark nor washed out.",
      fixLook({ brightness: Math.max(20, Math.min(200, f.brightness + (dark ? 25 : -20))) }, dark ? "Brighten the picture" : "Darken the picture"));
  }
  const busy = clutter(px);
  add("clutter", "Not too busy", 5, 1 - (busy - 0.16) / 0.2, busy <= 0.17 ? "Simple enough to understand at a glance." : "A lot is going on. Blurring or darkening the background makes the subject stand out.");

  const max = checks.reduce((s, c) => s + c.max, 0);
  const total = Math.round((100 * checks.reduce((s, c) => s + c.points, 0)) / max);
  return { total, verdict: total >= 85 ? "Ready to go" : total >= 70 ? "Good, with room to improve" : total >= 50 ? "Needs a few fixes" : "Hard to notice right now", checks };
}
