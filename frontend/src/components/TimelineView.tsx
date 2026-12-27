import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fmtTime, thumbUrl } from "../api";
import type { CapChunk } from "../timeline/captions";
import type { Mark } from "../timeline/copilot";
import { effectWindows, isAudioFx, moveEffectTo } from "../timeline/effects";
import { updateOverlay } from "../timeline/imageov";
import {
  clipDuration, clipEnd, expandLinked, updateMarker, findClip, linkedGroup, moveClip, moveClips, snap, snapPoints, timelineDuration, TITLE_TEMPLATES, trimEdge,
  updateBlur, updateTitle, type OpResult,
} from "../timeline/ops";
import { keyframeTimes } from "../timeline/keyframes";
import { packRows, trackHeight, tracksHeight, type Heights } from "../timeline/lanes";
import { TRANSITIONS, type Clip, type Effect, type Marker, type MediaMap, type Timeline, type Track } from "../timeline/types";
import { BLOCK, FilmStrip, Waveform } from "./ClipArt";
import { Icon } from "./ui";

export const SIZES: Record<string, Heights> = { S: { video: 40, audio: 32 }, M: { video: 58, audio: 44 }, L: { video: 96, audio: 76 } };
const RULER_H = 28, ROW = 21, OVERVIEW_H = 26;
const TICK_STEPS = [0.04, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
const FX_NAME: Record<Effect["kind"], string> = { censor: "Bleep", zoom: "Zoom", shake: "Shake", flash: "Flash", text: "Words", sfx: "Sound", image: "Picture", count: "Count", bass: "Bass" };

type Drag = {
  mode: "move" | "trim-start" | "trim-end";
  id: string;
  x0: number;
  orig: Clip;
  /** several selected clips dragged together (time only; they keep their tracks) */
  group?: string[];
  moved: boolean;
  preview?: OpResult;
  snapAt?: number | null;
};

export interface TimelineProps {
  projectId: string;
  timeline: Timeline;
  media: MediaMap;
  selection: string[];
  setSelection: (s: string[]) => void;
  playhead: number;
  seek: (t: number) => void;
  playing: boolean;
  pps: number;
  setPps: (n: number) => void;
  snapping: boolean;
  commit: (r: OpResult, label: string) => void;
  onDropMedia: (mediaId: string, time: number, trackId: string) => void;
  onTrackToggle: (trackId: string, flag: "muted" | "hidden" | "locked") => void;
  onTrackRole?: (trackId: string, role: "dialogue" | "music" | "narration") => void;
  onRemoveTrack: (trackId: string) => void;
  toolbar: React.ReactNode;
  /** beats of the music */
  markers?: { t: number; color: string; title: string }[];
  /** Phase 19: stretches the pacing checker found too still (shown in red on the ruler) */
  slow?: { start: number; end: number }[] | null;
  /** the user's own markers (M): click selects + seeks, drag moves */
  userMarkers?: Marker[];
  markerSel?: string | null;
  onMarkerSelect?: (id: string) => void;
  /** titles, pictures and blurs: click selects, drag moves, edges resize */
  overlaySel?: string | null;
  onOverlaySelect?: (kind: "title" | "blur" | "picture", id: string) => void;
  /** Phase 24: effects on their own lane: drag to move, right edge for the length */
  effects?: Effect[]; fxColor?: Record<string, string>; onEffect?: (e: Effect, label: string) => void; onEffectOpen?: (e: Effect) => void;
  captions?: CapChunk[] | null; onCaption?: (c: CapChunk) => void;
  /** first frames of new scenes in the footage */
  scenes?: number[];
  /** the copilot: places it changed (kept edits), or a preview waiting for a decision */
  aiPins?: { t: number; tone: string; label: string }[];
  preview?: { marks: Mark[]; view: "before" | "after" } | null;
  size?: string;
}

type LaneKind = "title" | "blur" | "picture" | "effect";
type ItemDrag = { kind: LaneKind; id: string; mode: "move" | "start" | "end"; x0: number; start: number; duration: number; moved: boolean };
interface Item { room?: number; key: string; id: string; kind: LaneKind; label: string; start: number; duration: number; color?: string; min: number; tip: string; off?: boolean; effect?: Effect; first: boolean }

export default function TimelineView(p: TimelineProps) {
  const { timeline, media, pps, playhead } = p;
  const H = SIZES[p.size ?? "M"] ?? SIZES.M;
  const P = useRef(p); P.current = p;                 // handlers always see the latest props…
  const scrollRef = useRef<HTMLDivElement>(null);     // …so the lanes don't redraw 60 times a second while playing
  const laneRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [view, setView] = useState({ left: 0, width: 1000 });
  const [dropTrack, setDropTrack] = useState<string | null>(null);
  const [item, setItem] = useState<ItemDrag | null>(null);
  const [itemNow, setItemNow] = useState<{ start: number; duration: number } | null>(null);
  const itemRef = useRef<{ d: ItemDrag; now: { start: number; duration: number } } | null>(null);
  const [mkDrag, setMkDrag] = useState<{ id: string; t: number } | null>(null);
  const zoomAnchor = useRef<{ t: number; px: number } | null>(null);

  const shown = drag?.preview?.timeline ?? timeline;
  // sizes come from the edit as it was before a drag, so rows don't jump under the mouse
  const heights = new Map(timeline.tracks.map((t) => [t.id, trackHeight(t, H)])), hOf = (t: Track) => heights.get(t.id) ?? H[t.kind];
  const duration = timelineDuration(timeline);
  const contentW = Math.max(duration * pps + Math.min(30 * pps, view.width * 0.6), view.width);

  // ---- viewport tracking
  useEffect(() => {
    const el = scrollRef.current!;
    const upd = () => setView((v) => (v.left === el.scrollLeft && v.width === el.clientWidth ? v : { left: el.scrollLeft, width: el.clientWidth }));
    upd();
    el.addEventListener("scroll", upd, { passive: true });
    const ro = new ResizeObserver(upd);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", upd); ro.disconnect(); };
  }, []);

  // ---- ctrl+wheel (or a pinch) zooms where the mouse is
  useEffect(() => {
    const el = scrollRef.current!;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const px = e.clientX - el.getBoundingClientRect().left;
      zoomAnchor.current = { t: (el.scrollLeft + px) / pps, px };
      P.current.setPps(Math.max(0.1, Math.min(800, pps * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.0045))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [pps]);
  // the zoom slider and buttons keep the playhead where it is on screen
  const lastPps = useRef(pps);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const was = lastPps.current;
    lastPps.current = pps;
    if (!el) return;
    const a = zoomAnchor.current;
    if (a) { el.scrollLeft = a.t * pps - a.px; zoomAnchor.current = null; return; }
    if (was !== pps) {
      const x = P.current.playhead * was - el.scrollLeft;
      const mid = el.clientWidth / 2;                 // playhead off screen: keep the middle of the view instead
      el.scrollLeft = Math.max(0, Math.min(contentW - el.clientWidth, x >= 0 && x <= el.clientWidth ? P.current.playhead * pps - x : ((el.scrollLeft + mid) / was) * pps - mid));
    }
  }, [pps]);

  // ---- keep the playhead in sight: while playing, and when something jumps to a place off screen
  const quiet = useRef(false);                        // the mouse is moving it: don't pull the view along
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || quiet.current) return;
    const x = playhead * pps;
    if (p.playing) { if (x > el.scrollLeft + el.clientWidth - 40 || x < el.scrollLeft) el.scrollLeft = x - 80; }
    else if (x > el.scrollLeft + el.clientWidth - 10 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - el.clientWidth * 0.3);
  }, [playhead, p.playing]);

  const timeAt = (clientX: number) => {
    const el = scrollRef.current!;
    return Math.max(0, (clientX - el.getBoundingClientRect().left + el.scrollLeft) / pps);
  };
  const trackAt = (clientY: number, kind: Track["kind"]) => {
    for (const t of timeline.tracks) {
      const el = laneRefs.current[t.id];
      if (!el || t.kind !== kind) continue;
      const r = el.getBoundingClientRect();
      if (clientY >= r.top && clientY < r.bottom) return t.id;
    }
    return undefined;
  };

  // ---- clip drag (move / trim) with live preview
  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current!;
      const dx = e.clientX - d.x0;
      if (!d.moved && Math.abs(dx) < 3) {
        // ignore click jitter unless the pointer moved to another track
        if (d.mode !== "move") return;
        const ref = findClip(timeline, d.id)!;
        const tr = trackAt(e.clientY, ref.track.kind);
        if (!tr || tr === ref.track.id) return;
      }
      const dt = dx / pps;
      const exclude = d.group ? expandLinked(timeline, d.group) : new Set(linkedGroup(timeline, d.id).map((r) => r.clip.id));
      const pts = P.current.snapping && !e.altKey ? snapPoints(timeline, exclude, P.current.playhead) : [];
      const thr = 8 / pps;
      let preview: OpResult;
      let snapAt: number | null = null;
      if (d.mode === "move") {
        let s = d.orig.start + dt;
        const dur = clipDuration(d.orig);
        const s1 = snap(s, pts, thr), s2 = snap(s + dur, pts, thr) - dur;
        if (s1 !== s && (Math.abs(s1 - s) <= Math.abs(s2 - s) || s2 === s)) { snapAt = s1; s = s1; }
        else if (s2 !== s) { snapAt = s2 + dur; s = s2; }
        const ref = findClip(timeline, d.id)!;
        preview = d.group
          ? moveClips(timeline, d.group, s - d.orig.start)
          : moveClip(timeline, d.id, s, trackAt(e.clientY, ref.track.kind) ?? ref.track.id);
      } else {
        const base = d.mode === "trim-start" ? d.orig.start : clipEnd(d.orig);
        let t = base + dt;
        const st = snap(t, pts, thr);
        if (st !== t) { snapAt = st; t = st; }
        preview = trimEdge(timeline, d.id, d.mode === "trim-start" ? "start" : "end", t, media);
      }
      const nd = { ...d, moved: true, preview, snapAt };
      dragRef.current = nd;
      setDrag(nd);
    };
    const onUp = () => {
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (d?.moved && d.preview) {
        P.current.commit(d.preview, d.mode === "move" ? (d.group ? `Move ${d.group.length} clips` : "Move clip") : "Trim clip");
      } else if (d?.group) {
        P.current.setSelection([d.id]); // a plain click on one of several selected clips selects just it
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
    return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
  }, [drag !== null]);

  const startDrag = (e: React.PointerEvent, clip: Clip, mode: Drag["mode"]) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const multi = e.shiftKey || e.ctrlKey || e.metaKey;
    if (multi) {
      P.current.setSelection(P.current.selection.includes(clip.id) ? P.current.selection.filter((x) => x !== clip.id) : [...P.current.selection, clip.id]);
      return;
    }
    const group = mode === "move" && P.current.selection.length > 1 && P.current.selection.includes(clip.id) ? [...P.current.selection] : undefined;
    if (!group && (!P.current.selection.includes(clip.id) || P.current.selection.length > 1)) P.current.setSelection([clip.id]);
    const track = findClip(timeline, clip.id)!.track;
    if (track.locked) return;
    const d: Drag = { mode, id: clip.id, x0: e.clientX, orig: clip, group, moved: false };
    dragRef.current = d;
    setDrag(d);
  };

  // ---- user markers: click = select + seek, drag = move (snaps like clips; Alt bypasses)
  const startMarker = (e: React.PointerEvent, m: Marker) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    p.onMarkerSelect?.(m.id);
    p.seek(m.t);
    const x0 = e.clientX;
    let moved = false, cur = m.t;
    const pts = snapPoints(timeline, new Set(), playhead);
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      let t = Math.max(0, m.t + (ev.clientX - x0) / pps);
      if (p.snapping && !ev.altKey) t = snap(t, pts, 8 / pps);
      cur = t;
      setMkDrag({ id: m.id, t });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      setMkDrag(null);
      if (moved) { p.commit(updateMarker(timeline, m.id, { t: cur }), "Move marker"); p.seek(cur); }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  };

  // ---- ruler scrub
  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    quiet.current = true;
    p.seek(timeAt(e.clientX));
    const el = scrollRef.current!;
    const move = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();           // past the edge: the view follows
      if (ev.clientX > r.right - 6) el.scrollLeft += 14; else if (ev.clientX < r.left + 6) el.scrollLeft -= 14;
      P.current.seek(timeAt(ev.clientX));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", () => { window.removeEventListener("pointermove", move); quiet.current = false; }, { once: true });
  };

  // ---- ruler ticks for the visible window only
  const ticks = useMemo(() => {
    const step = TICK_STEPS.find((s) => s * pps >= 90) ?? 3600;
    const minor = step / (step >= 60 ? 6 : 5);
    // integer indices avoid floating-point drift (e.g. 1.9999 labelled as "0:01")
    const perMajor = Math.round(step / minor);
    const i0 = Math.floor(view.left / pps / step) * perMajor, i1 = Math.ceil(((view.left + view.width) / pps + step) / minor);
    const out: { t: number; major: boolean }[] = [];
    for (let i = i0; i <= i1; i++) out.push({ t: Math.round(i * minor * 1e6) / 1e6, major: i % perMajor === 0 });
    return { out, step };
  }, [pps, view.left, view.width]);

  // ---- things with a place in time but no track: titles, pictures, blurs, effects
  const items = useMemo(() => {
    const over: Item[] = [
      ...(timeline.titles ?? []).map((x): Item => ({ key: x.id, id: x.id, kind: "title", start: x.start, duration: x.duration, min: 0.5, tip: "", first: true,
        label: x.text || TITLE_TEMPLATES.find((tt) => tt[0] === x.template)?.[1] || "Title" })),
      ...(timeline.overlays ?? []).map((x, i): Item => ({ key: x.id, id: x.id, kind: "picture", start: x.start, duration: x.duration, min: 0.1, tip: "", first: true, label: x.label || (x.backdrop ? "Intro card" : `Picture ${i + 1}`) })),
      ...(timeline.blurs ?? []).map((x): Item => ({ key: x.id, id: x.id, kind: "blur", start: x.start, duration: x.duration, min: 0.1, tip: "", first: true,
        label: { blur: "Blur", pixelate: "Pixelate", black: "Black box" }[x.mode] + (x.keys.length > 1 ? " · follows" : "") })),
    ];
    const fx: Item[] = (p.effects ?? []).flatMap((e) => {
      const w = effectWindows(timeline, e, isAudioFx(e.kind) ? "audio" : "video"), alt = w.length ? w : effectWindows(timeline, e, isAudioFx(e.kind) ? "video" : "audio");
      const name = e.kind === "text" ? e.text || "Words" : e.sound === "custom" ? "My sound" : (e.kind === "sfx" || e.kind === "censor") && e.sound ? e.sound[0].toUpperCase() + e.sound.slice(1) : FX_NAME[e.kind];
      return alt.map((q, i): Item => ({ key: `${e.id}:${i}`, id: e.id, kind: "effect", start: q.start, duration: q.end - q.start, min: 0.05, label: name, color: p.fxColor?.[e.kind], tip: e.word ? `“${e.word}”` : "", off: !e.enabled, effect: e, first: i === 0 }));
    });
    const fxr = packRows(fx, 2, 14 / pps);
    fxr.list.forEach((x, i) => { const nx = fxr.list.slice(i + 1).find((y) => y.row === x.row); x.room = nx ? nx.start - x.start - x.duration : 999; });   // for a name beside a tiny one
    return { over: packRows(over, 3, 14 / pps), fx: fxr };
  }, [timeline, p.effects, pps]);
  const overH = items.over.rows * ROW + 4, fxH = items.fx.rows * ROW + 4, capH = 22;
  const hasOver = items.over.list.length > 0, hasFx = items.fx.list.length > 0, hasCaps = !!p.captions?.length;
  const fullH = RULER_H + (hasCaps ? capH + 1 : 0) + (hasOver ? overH + 1 : 0) + (hasFx ? fxH + 1 : 0) + tracksHeight(timeline, H);

  const itemDown = (e: React.PointerEvent, x: Item, mode: ItemDrag["mode"]) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const d: ItemDrag = { kind: x.kind, id: x.id, mode, x0: e.clientX, start: x.start, duration: x.duration, moved: false };
    itemRef.current = { d, now: { start: x.start, duration: x.duration } };
    const pts = snapPoints(timeline, new Set(), P.current.playhead);
    const move = (ev: PointerEvent) => {
      const cur = itemRef.current!;
      if (!cur.d.moved && Math.abs(ev.clientX - d.x0) < 3) return;
      cur.d.moved = true;
      const dt = (ev.clientX - d.x0) / pps, sn = (t: number) => (P.current.snapping && !ev.altKey ? snap(t, pts, 8 / pps) : t);
      if (mode === "move") {
        let st = sn(d.start + dt);
        if (st === d.start + dt) st = sn(st + d.duration) - d.duration;
        cur.now = { start: Math.max(0, st), duration: d.duration };
      } else if (mode === "end") cur.now = { start: d.start, duration: Math.max(x.min, sn(d.start + d.duration + dt) - d.start) };
      else { const st = Math.min(d.start + d.duration - x.min, Math.max(0, sn(d.start + dt))); cur.now = { start: st, duration: d.duration + d.start - st }; }
      setItem({ ...cur.d }); setItemNow({ ...cur.now });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      const cur = itemRef.current!;
      itemRef.current = null; setItem(null); setItemNow(null);
      const q = P.current;
      if (x.kind === "effect") {
        if (cur.d.moved && x.effect) {
          if (mode === "move") { const r = moveEffectTo(q.timeline, x.effect, cur.now.start); if ("error" in r) q.commit({ error: r.error }, ""); else q.onEffect?.(r, `Move ${x.label.toLowerCase()}`); }
          else {
            const clip = q.timeline.tracks.flatMap((t) => t.clips).find((c) => c.media_id === x.effect!.media_id && x.effect!.source_time >= c.source_in - 1e-6 && x.effect!.source_time < c.source_out);
            q.onEffect?.({ ...x.effect, duration: Math.min(30, Math.max(0.05, Math.round(cur.now.duration * (clip?.speed ?? 1) * 1000) / 1000)) }, `${x.label} length`);
          }
        } else if (x.effect) q.onEffectOpen?.(x.effect);
        return;
      }
      if (cur.d.moved) {
        const patch = { start: cur.now.start, duration: cur.now.duration };
        q.commit(x.kind === "title" ? updateTitle(q.timeline, x.id, patch) : x.kind === "blur" ? updateBlur(q.timeline, x.id, patch) : updateOverlay(q.timeline, x.id, patch),
          mode === "move" ? `Move ${x.kind}` : `Resize ${x.kind}`);
      }
      q.onOverlaySelect?.(x.kind, x.id);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  };
  const itemLane = (list: (Item & { row: number })[], height: number, cls: string, testid: string) => (
    <div className={"lane ov-lane " + cls} style={{ height }} data-testid={testid}
      onPointerDown={(e) => { if (e.button === 0 && e.target === e.currentTarget) scrub(e); }}>
      {list.filter((x) => (x.start + x.duration) * pps >= view.left - 300 && x.start * pps <= view.left + view.width + 300).map((x) => {
        const mine = item && item.id === x.id && itemNow && (x.kind !== "effect" || x.first);
        const cur = mine ? itemNow! : x, w = Math.max(5, cur.duration * pps);
        const ends = x.kind !== "effect";
        return (
          <React.Fragment key={x.key}><div className={`ov-item ${x.kind}${p.overlaySel === x.id ? " sel" : ""}${mine ? " drag" : ""}${x.off ? " off" : ""}`} data-testid={`ov-${x.kind}`} data-id={x.id}
            style={{ left: cur.start * pps, width: w, top: 2 + x.row * ROW, height: ROW - 2, ...(x.color ? { ["--c" as any]: x.color } : {}) }}
            title={`${x.label}${x.tip ? " " + x.tip : ""} · ${fmtTime(cur.start)} · ${cur.duration.toFixed(1)} s${x.kind === "effect" ? " · drag to move, click for its settings" : ""}`}
            onPointerDown={(e) => itemDown(e, x, "move")}>
            {ends && w > 14 && <div className="handle l" onPointerDown={(e) => itemDown(e, x, "start")} />}
            {(x.kind !== "effect" || w > x.label.length * 6 + 12 || (x.room ?? 0) * pps <= x.label.length * 6 + 14) && w > 24 && <span className="ov-label">{x.label}</span>}
            {w > 10 && <div className="handle r" onPointerDown={(e) => itemDown(e, x, "end")} />}
          </div>
          {x.kind === "effect" && w <= x.label.length * 6 + 12 && !mine && (x.room ?? 0) * pps > x.label.length * 6 + 14 && <span className="ov-beside" style={{ left: cur.start * pps + w + 4, top: 2 + x.row * ROW }}>{x.label}</span>}
          </React.Fragment>);
      })}
    </div>
  );

  const visible = (c: Clip) => clipEnd(c) * pps >= view.left - 200 && c.start * pps <= view.left + view.width + 200;
  const invalid = drag?.preview?.error;
  const dragged = useMemo(() => (!drag?.moved ? null
    : drag.group ? expandLinked(timeline, drag.group) : new Set(linkedGroup(timeline, drag.id).map((r) => r.clip.id))),
  [drag?.moved, drag?.id, drag?.group, timeline]);
  const selected = useMemo(() => new Set(p.selection), [p.selection]);
  // redraw the lanes in steps of a block while scrolling, not at every pixel
  const block = Math.floor(view.left / (BLOCK / 2));

  const lanes = useMemo(() => shown.tracks.map((t, ti) => (
    <div key={t.id} ref={(el) => { laneRefs.current[t.id] = el; }}
      className={`lane trk ${t.kind}${t.role && t.kind === "audio" ? " " + t.role : ""}` + (t.locked ? " locked" : "") + (dropTrack === t.id ? " drop" : "") + (t.kind === "audio" && shown.tracks[ti - 1]?.kind === "video" ? " first-audio" : "")} data-track={t.name}
      style={{ height: hOf(t), ["--grid" as any]: `${ticks.step * pps}px` }}
      onPointerDown={(e) => { if (e.button === 0 && e.target === e.currentTarget) { P.current.setSelection([]); scrub(e); } }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("application/x-rjclip-media")) return;
        e.preventDefault(); setDropTrack(t.id);
      }}
      onDragLeave={() => setDropTrack(null)}
      onDrop={(e) => {
        const mid = e.dataTransfer.getData("application/x-rjclip-media");
        setDropTrack(null);
        if (!mid) return;
        e.preventDefault();
        let time = timeAt(e.clientX);
        if (P.current.snapping) time = snap(time, snapPoints(timeline, new Set(), P.current.playhead), 8 / pps);
        P.current.onDropMedia(mid, time, t.id);
      }}>
      {t.clips.filter(visible).map((c) => {
        const m = media[c.media_id];
        const w = clipDuration(c) * pps;
        const isDragged = !!dragged?.has(c.id);
        // the slice of the clip that's in view, in whole blocks
        const from = Math.max(0, Math.floor((view.left - 100 - c.start * pps) / BLOCK) * BLOCK);
        const to = Math.min(Math.ceil(w), Math.max(from + 1, Math.ceil((view.left + view.width + 100 - c.start * pps) / BLOCK) * BLOCK));
        const label = hOf(t) >= 40 ? 15 : 0, inner = hOf(t) - 5 - label;
        return (
          <div key={c.id}
            className={`clip ${t.kind}${selected.has(c.id) ? " sel" : ""}${isDragged ? " ghost" : ""}${isDragged && invalid ? " invalid" : ""}${(t.hidden || t.muted) ? " dim" : ""}${!m ? " missing" : ""}`}
            style={{ left: c.start * pps, width: Math.max(2, w - 1) }} data-clip={c.id}
            title={`${m?.original_name ?? "missing"} · ${fmtTime(clipDuration(c))}`}
            onPointerDown={(e) => startDrag(e, c, "move")}>
            {t.kind === "video" && m && w > 24 && (m.has_video
              ? <div className="art" style={{ top: label, ...(m.thumbnail ? { backgroundImage: `url(${thumbUrl(p.projectId, m.id)})` } : {}) }}><FilmStrip pid={p.projectId} clip={c} pps={pps} from={from} to={to} height={inner} /></div> : null)}
            {t.kind === "audio" && w > 4 && <div className="art" style={{ top: label }}><Waveform pid={p.projectId} clip={c} pps={pps} from={from} to={to} height={inner} ready={!!m?.waveform} /></div>}
            {c.transition_in && <div className="tr-mark" data-testid="transition-mark" title={`${TRANSITIONS.find((x) => x[0] === c.transition_in!.kind)?.[1] ?? "Transition"}, ${c.transition_in.duration.toFixed(1)} s`}
              style={{ width: Math.min(w / 2, Math.max(9, c.transition_in.duration * pps)) }} />}
            {!!c.fade_in && <div className="fade in" style={{ width: Math.min(w / 2, c.fade_in * pps) }} />}
            {!!c.fade_out && <div className="fade out" style={{ width: Math.min(w / 2, c.fade_out * pps) }} />}
            {w > 20 && keyframeTimes(c).map((kt) => (
              <div key={kt} className="kf-mark" style={{ left: (kt - c.start) * pps }} title={`Keyframe at ${fmtTime(kt)}`} />
            ))}
            {w > 30 && <div className="label">{c.label || m?.original_name || "missing media"}
              {c.speed !== 1 && <span className="speed">{c.speed}×</span>}</div>}
            {!t.locked && w > 14 && <>
              <div className="handle l" onPointerDown={(e) => startDrag(e, c, "trim-start")} />
              <div className="handle r" onPointerDown={(e) => startDrag(e, c, "trim-end")} />
            </>}
          </div>
        );
      })}
      {t.kind === "video" && ti === shown.tracks.findIndex((x) => x.kind === "video" && !x.hidden) && (p.scenes ?? []).filter((x) => x * pps >= view.left - 50 && x * pps <= view.left + view.width + 50).map((x) => (
        <button key={"sc" + x} className="scene-mark" data-testid="scene-mark" style={{ left: x * pps }} title={`A new scene starts here (${fmtTime(x)})`} aria-label={`New scene at ${fmtTime(x)}`}
          onPointerDown={(e) => { e.stopPropagation(); P.current.seek(x); }} />
      ))}
    </div>
  )), [shown, timeline, media, pps, block, view.width, H, dropTrack, dragged, invalid, selected, p.scenes, ticks.step, p.projectId]);

  const pvMarks = p.preview?.marks ?? [];
  const bands = p.preview ? (p.preview.view === "before" ? pvMarks.filter((m) => m.was).map((m) => ({ a: m.was![0], b: m.was![1], cls: "gone", label: m.label }))
    : pvMarks.filter((m) => m.tone !== "cut" && m.end !== undefined && !(m.t <= 0.01 && m.end >= duration - 0.05)).map((m) => ({ a: m.t, b: m.end!, cls: m.tone, label: m.label }))) : [];
  const flags = p.preview ? (p.preview.view === "after" ? pvMarks.map((m) => ({ t: m.t, tone: m.tone, label: m.label })) : pvMarks.filter((m) => m.was).map((m) => ({ t: m.was![0], tone: m.tone, label: m.label }))) : p.aiPins ?? [];

  return (
    <div className={"timeline" + (p.preview ? " previewing" : "")} data-size={p.size ?? "M"}>
      <div className="tl-tools">
        {p.toolbar}
        {drag && invalid && <span className="chip err">{invalid}</span>}
      </div>
      <Overview timeline={shown} duration={duration} view={view} pps={pps} playhead={playhead} preview={p.preview ?? null}
        onView={(t0) => { quiet.current = true; scrollRef.current!.scrollLeft = t0 * pps; setTimeout(() => { quiet.current = false; }, 0); }} onSeek={p.seek} />
      <div className="tl-body">
        <div className="tl-heads">
          <div className="ruler-spacer" style={{ height: RULER_H }} />
          {hasCaps && <div className="tl-head mini" style={{ height: capH }} title="Captions (Effects tab). Click one to fix its words">Captions</div>}
          {hasOver && <div className="tl-head mini ov-head" style={{ height: overH }} title="Titles, pictures and blurs (Text and Blur tabs)">Overlays</div>}
          {hasFx && <div className="tl-head mini" style={{ height: fxH }} title="Effects and sounds (Effects tab). Drag them to move them">Effects</div>}
          {timeline.tracks.map((t, ti) => (
            <div key={t.id} className={`tl-head ${t.kind}${t.role && t.kind === "audio" ? " " + t.role : ""}${t.kind === "audio" && timeline.tracks[ti - 1]?.kind === "video" ? " first-audio" : ""}`} style={{ height: hOf(t) }}>
              <span className="name">{t.name}
                {/* Phase 22: what the track is, and its mixer level / solo */}
                <span className="sub" data-testid="track-sub">
                  {t.kind === "video" ? (t.tag ? t.tag : "") : t.role === "music" ? "Music" : t.role === "narration" ? "Voice-over" : "Voice"}
                  {t.kind === "audio" && Math.abs((t.volume ?? 1) - 1) > 0.004 && <b title="Level in the sound mixer (Music tab)"> {Math.round((t.volume ?? 1) * 100)}%</b>}
                  {t.kind === "audio" && t.solo && <b className="solo" title="Solo: only solo tracks are heard"> S</b>}
                </span></span>
              {t.kind === "video" ? (
                <button className={"tbtn" + (t.hidden ? " on" : "")} title={t.hidden ? "Show track" : "Hide track"} onClick={() => p.onTrackToggle(t.id, "hidden")}><Icon name={t.hidden ? "eyeoff" : "eye"} size={14} /></button>
              ) : (
                <button className={"tbtn" + (t.muted ? " on" : "")} title={t.muted ? "Unmute track" : "Mute track"} onClick={() => p.onTrackToggle(t.id, "muted")}><Icon name={t.muted ? "mute" : "vol"} size={14} /></button>
              )}
              {t.kind === "audio" && p.onTrackRole && (
                <button className="tbtn role" data-role={t.role ?? "dialogue"}
                  title={t.role === "music" ? "Music track (quieter while someone talks) — click to make it narration"
                    : t.role === "narration" ? "Narration track (everything else gets quieter while you talk) — click to make it dialogue"
                    : "Dialogue track — click to make it a music track"}
                  onClick={() => p.onTrackRole!(t.id, t.role === "music" ? "narration" : t.role === "narration" ? "dialogue" : "music")}>
                  <Icon name={t.role === "music" ? "music" : "mic"} size={14} />{t.role === "narration" && <span style={{ fontSize: 9, fontWeight: 700 }}>N</span>}</button>
              )}
              <button className={"tbtn" + (t.locked ? " on" : "")} title={t.locked ? "Unlock track" : "Lock track"} onClick={() => p.onTrackToggle(t.id, "locked")}><Icon name={t.locked ? "lock" : "unlock"} size={14} /></button>
              <span className="spacer" />
              {t.clips.length === 0 && timeline.tracks.filter((x) => x.kind === t.kind).length > 1 && (
                <button className="tbtn" title="Remove empty track" onClick={() => p.onRemoveTrack(t.id)}><Icon name="x" size={13} /></button>
              )}
            </div>
          ))}
        </div>

        <div className="tl-scroll" ref={scrollRef}>
          <div className="tl-canvas" style={{ width: contentW }}>
            <div className="ruler" onPointerDown={scrub} style={{ height: RULER_H }}>
              {(p.slow ?? []).map((s, i) => (
                <div key={"slow" + i} className="slow-mark" data-testid="slow-stretch" title={`Nothing changes on screen for ${(s.end - s.start).toFixed(1)} s`}
                  style={{ left: s.start * pps, width: Math.max(2, (s.end - s.start) * pps) }} />
              ))}
              {(p.markers ?? []).filter((m) => m.t * pps >= view.left - 10 && m.t * pps <= view.left + view.width + 10).map((m, i) => (
                <div key={"m" + i} className="beat-mark" title={m.title} style={{ left: m.t * pps, background: m.color }} />
              ))}
              {flags.filter((m) => m.t * pps >= view.left - 10 && m.t * pps <= view.left + view.width + 10).slice(0, 400).map((m, i) => (
                <button key={"ai" + i} className={"ai-mark " + m.tone} data-testid="ai-mark" title={`Copilot: ${m.label}`} aria-label={`Copilot edit at ${fmtTime(m.t)}: ${m.label}`} style={{ left: m.t * pps }}
                  onPointerDown={(e) => { e.stopPropagation(); p.seek(m.t); }} />
              ))}
              {(p.userMarkers ?? []).map((m) => ({ ...m, t: mkDrag?.id === m.id ? mkDrag.t : m.t }))
                .filter((m) => m.t * pps >= view.left - 160 && m.t * pps <= view.left + view.width + 10).map((m) => (
                <div key={m.id} className={"umarker" + (p.markerSel === m.id ? " sel" : "")} data-testid="user-marker"
                  title={`${m.label || "Marker"} · ${fmtTime(m.t)} — click to select, drag to move`}
                  style={{ left: m.t * pps, ["--mc" as any]: m.color }} onPointerDown={(e) => startMarker(e, m)}>
                  <span>{m.label}</span>
                </div>
              ))}
              {ticks.out.map(({ t, major }) => (
                <div key={t.toFixed(4)} className={"tick" + (major ? "" : " minor")} style={{ left: t * pps }}>
                  {major && <span>{fmtTime(t, ticks.step < 1)}</span>}
                </div>
              ))}
            </div>
            {hasCaps && (
              <div className="lane cap-lane" style={{ height: capH }} data-testid="caption-lane" onPointerDown={(e) => { if (e.button === 0 && e.target === e.currentTarget) scrub(e); }}>
                {p.captions!.filter((c) => c.end * pps >= view.left - 50 && c.start * pps <= view.left + view.width + 50).map((c, i) => (
                  <button key={i + ":" + c.start} className={"cap-item" + (playhead >= c.start && playhead < c.end ? " now" : "")} style={{ left: c.start * pps, width: Math.max(3, (c.end - c.start) * pps - 1) }} title={`“${c.text}” · click to fix the words`}
                    onClick={() => p.onCaption?.(c)}>{(c.end - c.start) * pps > 22 && c.text}</button>
                ))}
              </div>
            )}
            {hasOver && itemLane(items.over.list, overH, "over", "overlay-lane")}
            {hasFx && itemLane(items.fx.list, fxH, "fx", "effect-lane")}
            {lanes}
            {bands.map((b, i) => <div key={"b" + i} className={"ai-band " + b.cls} data-testid="ai-band" title={b.label} style={{ left: b.a * pps, width: Math.max(2, (b.b - b.a) * pps), top: RULER_H, height: fullH - RULER_H }} />)}
            <div className="playhead" style={{ transform: `translateX(${playhead * pps}px)`, height: fullH }}><span className="ph-time mono" style={{ transform: `translateX(${-Math.max(0, Math.min(50, ((playhead * pps - view.left) / 40) * 50))}%)` }}>{fmtTime(playhead)}</span></div>
            {drag?.snapAt != null && <div className="snapline" style={{ left: drag.snapAt * pps, height: fullH }} />}
            {(p.userMarkers ?? []).filter((m) => p.markerSel === m.id || mkDrag?.id === m.id).map((m) => (
              <div key={"ml" + m.id} className="umarker-line" style={{ left: (mkDrag?.id === m.id ? mkDrag.t : m.t) * pps, borderColor: m.color, height: fullH }} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The whole edit in one strip: drag the window to move along, drag its edges to zoom, click to jump. */
function Overview({ timeline, duration, view, pps, playhead, preview, onView, onSeek }: {
  timeline: Timeline; duration: number; view: { left: number; width: number }; pps: number; playhead: number; preview: { marks: Mark[]; view: string } | null;
  onView: (t0: number) => void; onSeek: (t: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const D = Math.max(1, duration);
  const rows = useMemo(() => {
    const ts = timeline.tracks.filter((t) => t.clips.length), h = Math.max(1.5, Math.min(5, (OVERVIEW_H - 8) / Math.max(1, ts.length)));
    return ts.map((t, i) => t.clips.map((c) => <i key={c.id} className={t.kind === "video" ? "v" : t.role === "music" ? "m" : t.role === "narration" ? "n" : "a"}
      style={{ left: `${(c.start / D) * 100}%`, width: `max(1px, calc(${(clipDuration(c) / D) * 100}% - 1px))`, top: 4 + i * h, height: Math.max(1, h - 1) }} />));
  }, [timeline, D]);
  if (duration <= 0) return <div className="overview" style={{ height: OVERVIEW_H }} />;
  const a = view.left / pps, b = Math.min(D, (view.left + view.width) / pps);
  const at = (e: { clientX: number }) => { const r = ref.current!.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * D; };
  const pan = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const t0 = at(e), a0 = a;
    const move = (ev: PointerEvent) => onView(Math.max(0, a0 + at(ev) - t0));
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", () => window.removeEventListener("pointermove", move), { once: true });
  };
  return (
    <div className="overview" style={{ height: OVERVIEW_H }}>
      <div className="ov-track" ref={ref} data-testid="overview" title="The whole video. Click to jump, drag the window to move along"
        onPointerDown={(e) => { if (e.button !== 0) return; const t = Math.max(0, Math.min(D, at(e))); onSeek(t); onView(Math.max(0, t - (b - a) / 2)); }}>
        {rows}
        {preview?.view === "before" && preview.marks.filter((m) => m.was).map((m, i) => <em key={i} style={{ left: `${(m.was![0] / D) * 100}%`, width: `${((m.was![1] - m.was![0]) / D) * 100}%` }} />)}
        {b - a < D * 0.995 && <div className="ov-window" data-testid="overview-window" style={{ left: `${(a / D) * 100}%`, width: `${((b - a) / D) * 100}%` }} onPointerDown={pan} />}
        <u style={{ left: `${(Math.min(playhead, D) / D) * 100}%` }} />
      </div>
    </div>
  );
}
