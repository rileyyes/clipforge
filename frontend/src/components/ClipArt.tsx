import React, { memo, useEffect, useRef, useState } from "react";
import { fmtTime, waveformUrl } from "../api";
import type { Clip } from "../timeline/types";

// Phase 24: what's inside a clip on the timeline. Both pictures only draw the part you can see
// (in steps of BLOCK pixels), so a two-hour recording stays as quick as a short one.
export const BLOCK = 512;

interface Strip { interval: number; count: number; cols: number; w: number; h: number; img: HTMLImageElement }
const strips = new Map<string, Promise<Strip | null>>();
function getStrip(pid: string, mid: string): Promise<Strip | null> {
  const key = pid + mid;
  if (!strips.has(key)) strips.set(key, (async () => {
    const base = `/api/projects/${pid}/media/${mid}/filmstrip`;
    const r = await fetch(base);
    if (!r.ok) return null;
    const m = await r.json();
    const img = new Image();
    img.src = `${base}.jpg`;
    await img.decode();
    return { ...m, img };
  })().catch(() => { strips.delete(key); return null; }));
  return strips.get(key)!;
}

const waves = new Map<string, Promise<{ peaks_per_second: number; peaks: number[] } | null>>();
function getWave(pid: string, mid: string) {
  const key = pid + mid;
  if (!waves.has(key)) waves.set(key, fetch(waveformUrl(pid, mid)).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return waves.get(key)!;
}

interface Part { pid: string; clip: Clip; pps: number; from: number; to: number; height: number }
const setup = (cv: HTMLCanvasElement, w: number, h: number) => {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.max(1, Math.round(w * dpr)); cv.height = Math.max(1, Math.round(h * dpr));
  const c = cv.getContext("2d")!;
  c.scale(dpr, dpr);
  return c;
};

/** Pictures from the recording, each at its own moment (trims and speed included). */
export const FilmStrip = memo(function FilmStrip({ pid, clip, pps, from, to, height }: Part) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let on = true;
    getStrip(pid, clip.media_id).then((s) => {
      const cv = ref.current;
      if (!on || !cv) return;
      const c = setup(cv, to - from, height);
      if (!s) { cv.dataset.drawn = "none"; return; }
      const tw = Math.max(8, (height * s.w) / s.h);
      for (let i = Math.floor(from / tw); i * tw < to; i++) {
        const t = clip.source_in + (Math.max(0, i * tw + Math.min(tw, 2)) / pps) * clip.speed;
        const k = Math.max(0, Math.min(s.count - 1, Math.floor(t / s.interval + 1e-6)));
        c.drawImage(s.img, (k % s.cols) * s.w, Math.floor(k / s.cols) * s.h, s.w, s.h, i * tw - from, 0, tw + 0.5, height);
      }
      cv.dataset.drawn = "yes";
    });
    return () => { on = false; };
  }, [pid, clip.media_id, clip.source_in, clip.speed, pps, from, to, height]);
  return <canvas ref={ref} data-testid="filmstrip" className="film" style={{ left: from, width: to - from, height }} />;
});

/** The sound, as loud as it plays (clip volume and fades included). */
export const Waveform = memo(function Waveform({ pid, clip, pps, from, to, height, ready }: Part & { ready: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ready) return;
    let on = true;
    getWave(pid, clip.media_id).then((wf) => {
      const cv = ref.current;
      if (!on || !cv || !wf) return;
      const w = to - from, c = setup(cv, w, height), mid = height / 2;
      const per = (clip.speed / pps) * wf.peaks_per_second, a = clip.source_in * wf.peaks_per_second + from * per;
      const dur = (clip.source_out - clip.source_in) / clip.speed, gain = Math.min(2, clip.volume);
      const color = getComputedStyle(cv).color;
      c.fillStyle = color;
      c.beginPath();
      for (let x = 0; x < w; x++) {
        const i0 = Math.floor(a + x * per), i1 = Math.max(i0 + 1, Math.floor(a + (x + 1) * per));
        let p = 0;
        if (per < 1) {                      // zoomed in past the data: in between two values
          const f = a + (x + 0.5) * per, j = Math.floor(f), q = f - j;
          p = (wf.peaks[j] ?? 0) * (1 - q) + (wf.peaks[j + 1] ?? wf.peaks[j] ?? 0) * q;
        } else for (let i = i0; i < i1 && i < wf.peaks.length; i++) if (wf.peaks[i] > p) p = wf.peaks[i];
        const t = (from + x) / pps;
        const fade = Math.min(1, clip.fade_in ? t / clip.fade_in : 1, clip.fade_out ? (dur - t) / clip.fade_out : 1);
        // a gentle curve, so quiet speech is still visible
        const h = Math.min(mid - 1, Math.max(0.5, Math.pow(p / 255, 0.7) * mid * gain * Math.max(0, fade)));
        c.rect(x, mid - h, 1, h * 2);
      }
      c.fill();
      cv.dataset.drawn = "yes";
    });
    return () => { on = false; };
  }, [pid, clip.media_id, clip.source_in, clip.source_out, clip.speed, clip.volume, clip.fade_in, clip.fade_out, pps, from, to, height, ready]);
  return <canvas ref={ref} data-testid="waveform" className="wave" style={{ left: from, width: to - from, height }} />;
});

/** A picture in the media library: move the mouse across it to skim through the recording. */
export function SkimThumb({ pid, mid, duration, poster, children }: { pid: string; mid: string; duration: number; poster?: string; children?: React.ReactNode }) {
  const [at, setAt] = useState<{ u: number; s: Strip } | null>(null);
  const want = useRef<number | null>(null);
  const move = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect(), u = Math.max(0, Math.min(0.999, (e.clientX - r.left) / r.width));
    want.current = u;
    getStrip(pid, mid).then((s) => { if (s && want.current !== null) setAt({ u: want.current, s }); });
  };
  const k = at ? Math.min(at.s.count - 1, Math.floor((at.u * duration) / at.s.interval)) : 0;
  return (
    <div className="media-thumb" data-testid="skim" onPointerMove={move} onPointerLeave={() => { want.current = null; setAt(null); }}
      style={poster ? { backgroundImage: `url(${poster})` } : {}}>
      {at && <div className="scrub" style={{
        backgroundImage: `url(${at.s.img.src})`, backgroundSize: `${at.s.cols * 100}% ${Math.ceil(at.s.count / at.s.cols) * 100}%`,
        backgroundPosition: `${at.s.cols > 1 ? ((k % at.s.cols) / (at.s.cols - 1)) * 100 : 0}% ${at.s.count > at.s.cols ? (Math.floor(k / at.s.cols) / (Math.ceil(at.s.count / at.s.cols) - 1)) * 100 : 0}%`,
        ["--at" as any]: `${at.u * 100}%` }} />}
      {children}
      <span className="dur mono">{fmtTime(at ? at.u * duration : duration, false)}</span>
    </div>
  );
}
