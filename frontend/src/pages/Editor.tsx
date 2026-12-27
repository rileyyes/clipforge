import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, fmtTime } from "../api";
import Inspector from "../components/Inspector";
import EffectsPanel, { FX_COLOR } from "../components/EffectsPanel";
import HistoryPanel from "../components/HistoryPanel";
import FaceCamPanel from "../components/FaceCamPanel";
import ScriptPanel from "../components/ScriptPanel";
import TitlesPanel from "../components/TitlesPanel";
import PictureOverlayPanel from "../components/PictureOverlayPanel";
import { setOverlayKey, updateOverlay } from "../timeline/imageov";
import { NameTagsPanel } from "../components/NameTagsPanel";
import BlurPanel from "../components/BlurPanel";
import BeatPanel from "../components/BeatPanel";
import MediaLibrary from "../components/MediaLibrary";
import Monitor from "../components/Monitor";
import TimelineView from "../components/TimelineView";
import Tour, { tourWanted } from "../components/Tour";
import { Icon, useJobs, useToast } from "../components/ui";
import { captionChunks } from "../timeline/captions";
import MusicSection from "../components/MusicSection";
import MixerSection from "../components/MixerSection";
import { columns, defaultLayout, fit, loadLayout, saveLayout, type Layout } from "../timeline/layout";
import MulticamPanel from "../components/MulticamPanel";
import AutoColor from "../components/AutoColor";
import { headingOf, sectionKey, useFoldable } from "../components/useFoldable";
import ToolSearch from "../components/ToolSearch";
import type { Tool } from "../timeline/tools";
import { toggleTheme } from "../theme";
import CopilotPanel, { AskBar, CopilotMark } from "../components/CopilotPanel";
import { useCopilot, type Run, scanFootage } from "../useCopilot";
import { pinMark, pinnedAt, type EditDoc } from "../timeline/copilot";
import ProTools from "../components/ProTools";
import BrandApply from "../components/BrandApply";
import SmartPanel from "../components/SmartPanel";
import type { Word } from "../timeline/cleanup";
import { History } from "../timeline/history";
import {
  addMarker, addMedia, addTrack, beatTimes, cutRanges, deleteClips, duplicateClip, expandLinked, findClip, linkClips, markerNear, moveClip,
  removeMarker, removeTrack, sanitize, updateTitle, setFades, setTrackRole, unlinkClips, updateMarker,
  setTransition, smoothJumpCuts, splitAt, timelineDuration, toggleTrack, trimEdge, updateClip, type ClipPatch, type JumpCutMode, type OpResult,
} from "../timeline/ops";
import { MARKER_COLORS, type AudioSettings, type CaptionSettings, type Effect, type FaceCam, type MediaMap, type Project, type Timeline } from "../timeline/types";

/** zoomed all the way out: a two-hour video still fits on the screen */
const MIN_PPS = 0.1;
type Doc = { timeline: Timeline; effects: Effect[]; captions: CaptionSettings; audio: AudioSettings; facecam: FaceCam | null };
import { go } from "../router";

interface AiPin { media_id: string; source_time: number; tone: "cut" | "add" | "change"; label: string }
const pinsKey = (pid: string) => `cf:aipins:${pid}`;
function loadPins(pid: string): AiPin[] {
  try { const v = JSON.parse(localStorage.getItem(pinsKey(pid)) ?? "[]"); return Array.isArray(v) ? v.filter((x) => x && typeof x.media_id === "string" && Number.isFinite(x.source_time)).slice(-400) : []; } catch { return []; }
}
function savePins(pid: string, p: AiPin[]) { try { localStorage.setItem(pinsKey(pid), JSON.stringify(p)); } catch { /* storage unavailable */ } }

type SaveState = "saved" | "pending" | "saving" | "error" | "conflict";

export default function Editor({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<Project | null>(null);
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [effects, setEffects] = useState<Effect[]>([]);
  const [captions, setCaptions] = useState<CaptionSettings | null>(null);
  const [audio, setAudioState] = useState<AudioSettings | null>(null);
  const [facecam, setFacecamState] = useState<FaceCam | null>(null);
  const [lightPreview, setLightPreview] = useState(() => { try { return localStorage.getItem("cf:lightPreview") === "1"; } catch { return false; } });
  const [rightTab, setRightTab] = useState<"clip" | "fx" | "text" | "blur" | "beat" | "script" | "cam" | "ai" | "history">("clip");
  const [overlaySel, setOverlaySel] = useState<string | null>(null);
  const [markerSel, setMarkerSel] = useState<string | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [dock, setDock] = useState<"media" | "copilot">("media");
  const [pins, setPins] = useState<AiPin[]>(() => loadPins(projectId));
  const [scenes, setScenes] = useState<number[]>([]);
  const [unscanned, setUnscanned] = useState<string[] | null>(null);         // null: not known yet
  const [scanning, setScanning] = useState(false);
  const [showScenes, setShowScenes] = useState(() => { try { return localStorage.getItem("cf:hints") !== "0"; } catch { return true; } });
  const [tlSize, setTlSizeState] = useState<string>(() => { try { return localStorage.getItem("cf:trackSize") ?? "M"; } catch { return "M"; } });
  const setTlSize = (v: string) => { setTlSizeState(v); try { localStorage.setItem("cf:trackSize", v); } catch { /* storage unavailable */ } };
  const [tour, setTour] = useState(tourWanted);
  const [beats, setBeats] = useState<Record<string, { bpm: number; beats: number[] }>>({});
  const [showBeats, setShowBeats] = useState(true);
  const [drawing, setDrawing] = useState<null | { onBox: (b: { x: number; y: number; w: number; h: number }) => void }>(null);
  /** Phase 19: drawing for a title on the preview (highlighter box, route points) */
  const [slow, setSlow] = useState<{ start: number; end: number }[] | null>(null);
  const [titleDraw, setTitleDraw] = useState<null | { id: string; kind: "box" | "points"; points: [number, number][] }>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pps, setPps] = useState(40);
  const [snapping, setSnapping] = useState(true);
  const [save, setSave] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState("");
  const [loadError, setLoadError] = useState("");
  // Phase 22: panel sizes (dragged, remembered, squeezed to fit the window)
  const [layout, setLayoutState] = useState<Layout>(() => loadLayout(window.innerWidth, window.innerHeight));
  const layoutRef = useRef(layout);
  const setLayout = (next: Layout, save = false) => {
    const f = fit(next, window.innerWidth, window.innerHeight);
    layoutRef.current = f; setLayoutState(f);
    if (save) saveLayout(f);
  };
  useEffect(() => {
    const on = () => setLayout(layoutRef.current);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const tlHeight = layout.timeline;
  const sideRef = useRef<HTMLDivElement>(null);
  const fold = useFoldable(sideRef, rightTab);
  const [, force] = useState(0);
  const history = useRef(new History<Doc>());
  const lastLabel = useRef<{ label: string; at: number }>({ label: "", at: 0 });
  const editRev = useRef(0);
  const dirty = useRef(false);
  const saving = useRef(false);
  const latest = useRef<{ timeline: Timeline | null; project: Project | null; effects: Effect[]; captions: CaptionSettings | null; audio: AudioSettings | null; facecam: FaceCam | null }>({ timeline: null, project: null, effects: [], captions: null, audio: null, facecam: null });
  latest.current = { timeline, project, effects, captions, audio, facecam };
  const toast = useToast();
  const { jobs, refresh: refreshJobs } = useJobs(projectId);
  // transcript words (for the Script tab and the caption preview)
  const [byMedia, setByMedia] = useState<Record<string, Word[]> | null>(null);
  const transcribed = jobs.filter((j) => j.kind === "transcribe" && j.status === "succeeded").length;
  const loadWords = () => fetch(`/api/projects/${projectId}/words`).then((r) => r.json()).then((d) => setByMedia(d.media ?? {})).catch(() => setByMedia({}));
  useEffect(() => { loadWords(); }, [projectId, transcribed]);
  const fixWord = async (media_id: string, start: number, text: string) => {
    try {
      const r = await api.fixWord(projectId, media_id, start, text);
      setByMedia((m) => m && ({ ...m, [media_id]: (m[media_id] ?? []).map((w) => (w.start === start ? { ...w, text: r.word.text, fixed: true } as Word : w)) }));
      return true;
    } catch (e: any) { toast(e.message, true); return false; }
  };

  // ---------------------------------------------------------------- load
  const reloadMedia = useCallback(async () => {
    const p = await api.project(projectId);
    setProject((cur) => (cur ? { ...cur, media: p.media, missing_media: p.missing_media, mattes: p.mattes, revision: p.revision, watermark: p.watermark ?? null } : p));
  }, [projectId]);

  useEffect(() => {
    localStorage.setItem("cf:lastProject", projectId);
    api.project(projectId).then((p) => {
      setProject(p); setTimeline(p.timeline); setEffects(p.effects ?? []); setCaptions(p.captions); setAudioState(p.audio); setFacecamState(p.facecam ?? null); editRev.current = p.edit_revision;
      // zoom so the edit roughly fits
      const d = timelineDuration(p.timeline);
      if (d > 0) setPps(Math.max(2, Math.min(200, (window.innerWidth - 220) / (d * 1.15))));
    }).catch((e) => setLoadError(e instanceof ApiError && e.status === 404 ? "This project doesn't exist (it may have been deleted)." : e.message));
  }, [projectId]);

  // derived media (thumbnails/waveforms/proxies) finish in the background → refresh
  const doneDerives = jobs.filter((j) => (j.kind === "derive_media" || j.kind === "facecam_matte") && j.status === "succeeded").length;
  useEffect(() => { if (project) reloadMedia(); }, [doneDerives]);

  const media: MediaMap = useMemo(() => Object.fromEntries((project?.media ?? []).map((m) => [m.id, m])), [project?.media]);

  // ---------------------------------------------------------------- autosave
  const flush = useCallback(async () => {
    if (saving.current || !dirty.current) return;
    const { timeline: tl, project: p, effects: fxs, captions: caps, audio: aud, facecam: cam } = latest.current;
    if (!tl || !p) return;
    saving.current = true; dirty.current = false; setSave("saving");
    try {
      const saved = await api.saveTimeline(projectId, editRev.current, tl, p.output, fxs, caps ?? undefined, aud ?? undefined, cam);
      editRev.current = saved.edit_revision;
      setProject((cur) => (cur ? { ...cur, media: saved.media, mattes: saved.mattes, revision: saved.revision, updated_at: saved.updated_at } : saved));
      setSave(dirty.current ? "pending" : "saved");
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 409) { setSave("conflict"); }
      else { setSave("error"); setSaveError(e.message); dirty.current = true; }
    } finally {
      saving.current = false;
      if (dirty.current) setTimeout(flush, 300);
    }
  }, [projectId]);

  useEffect(() => {
    if (!dirty.current) return;
    setSave("pending");
    const t = setTimeout(flush, 700);
    return () => clearTimeout(t);
  }, [timeline, effects, captions, audio, facecam]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current || saving.current) { e.preventDefault(); } };
    window.addEventListener("beforeunload", warn);
    return () => { window.removeEventListener("beforeunload", warn); if (dirty.current) flush(); };
  }, [flush]);

  // ---------------------------------------------------------------- editing
  function snapshot(): Doc {
    const l = latest.current;
    return { timeline: l.timeline!, effects: l.effects, captions: l.captions!, audio: l.audio!, facecam: l.facecam };
  }

  /** While the copilot shows a preview, the edit on screen isn't yours yet: decide first. */
  const previewing = useRef(false);
  const blockedByPreview = () => { if (previewing.current) toast("Keep or discard the copilot's preview first", true); return previewing.current; };
  /** ``coalesce``: slider drags with the same label within 0.8 s become one undo step. */
  const commit = useCallback((r: OpResult, label: string, coalesce = false) => {
    if (blockedByPreview()) return false;
    if (r.error !== undefined) { toast(r.error, true); return false; }
    const cur = latest.current.timeline!;
    if (r.timeline === cur) return true;
    const now = Date.now();
    if (!(coalesce && lastLabel.current.label === label && now - lastLabel.current.at < 800)) history.current.push(snapshot(), label);
    lastLabel.current = { label, at: now };
    dirty.current = true;
    setTimeline(sanitize(r.timeline));
    if (r.created?.length && label !== "Split") setSelection([r.created[0]]);
    return true;
  }, [toast]);

  const restore = (d: Doc) => { dirty.current = true; setTimeline(d.timeline); setEffects(d.effects); setCaptions(d.captions); setAudioState(d.audio); setFacecamState(d.facecam); };
  const undo = () => {
    if (blockedByPreview()) return;
    const e = history.current.undo(snapshot());
    if (!e) return;
    restore(e.state); toast(`Undo: ${e.label}`);
  };
  const redo = () => {
    if (blockedByPreview()) return;
    const e = history.current.redo(snapshot());
    if (!e) return;
    restore(e.state); toast(`Redo: ${e.label}`);
  };
  /** Light preview: play 540p copies. Makes any that are missing (in the background). */
  const toggleLightPreview = async (on: boolean) => {
    setLightPreview(on);
    try { localStorage.setItem("cf:lightPreview", on ? "1" : "0"); } catch { /* storage unavailable */ }
    if (!on || !project) return;
    const need = project.media.filter((m) => m.has_video && !m.proxy);
    for (const m of need) { try { await api.rebuildPreviews(projectId, m.id, true); } catch (e: any) { toast(e.message, true); } }
    if (need.length) { toast(`Making light previews for ${need.length} file${need.length === 1 ? "" : "s"} — full quality plays until they're ready`); refreshJobs(); }
  };
  /** Save pending edits now (used before snapshots and restores). */
  const flushNow = async () => {
    for (let i = 0; i < 50 && saving.current; i++) await new Promise((r) => setTimeout(r, 100));
    if (dirty.current) await flush();
  };
  const onRestored = (p: Project) => {
    dirty.current = false;
    history.current.clear();
    editRev.current = p.edit_revision;
    setProject(p); setTimeline(p.timeline); setEffects(p.effects ?? []); setCaptions(p.captions); setAudioState(p.audio); setFacecamState(p.facecam ?? null);
    setSelection([]); setSave("saved");
  };
  /** Effects/captions edits share the timeline's undo history; rapid slider moves coalesce. */
  const setFx = (next: Effect[], caps: CaptionSettings, label: string) => {
    if (blockedByPreview()) return;
    const now = Date.now();
    if (!(lastLabel.current.label === label && now - lastLabel.current.at < 800)) history.current.push(snapshot(), label);
    lastLabel.current = { label, at: now };
    dirty.current = true; setEffects(next); setCaptions(caps); force((n) => n + 1);
  };
  const setFacecam = (next: FaceCam | null, label: string) => {
    if (blockedByPreview()) return;
    const now = Date.now();
    if (!(lastLabel.current.label === label && now - lastLabel.current.at < 800)) history.current.push(snapshot(), label);
    lastLabel.current = { label, at: now };
    dirty.current = true; setFacecamState(next); force((n) => n + 1);
  };
  const finishRoute = () => {
    const d = titleDraw;
    if (!d) return;
    if (d.points.length >= 2) commit(updateTitle(timeline!, d.id, { points: d.points }), "Draw route");
    else toast("Click at least two points on the picture", true);
    setTitleDraw(null);
  };
  const smoothCuts = (mode: JumpCutMode) => {
    const r = smoothJumpCuts(timeline!, mode);
    if (r.error !== undefined) return toast(r.error, true);
    if (mode === "off") { commit(r, "Plain jump cuts"); return toast("Jump cuts are plain cuts again"); }
    if (!r.count) return toast("No jump cuts found on V1 (back-to-back pieces of the same footage with a bit cut out)", true);
    commit(r, "Smooth jump cuts");
    toast(`${r.count} jump cut${r.count === 1 ? "" : "s"} smoothed with ${{ punch: "zoom punch-ins", blend: "quick blends", whip: "whip pans" }[mode]}`);
  };
  // Phase 24: the copilot works on a copy; keeping its result is one undo step
  const keptAt = useRef(new Map<number, string>());
  const copilot = useCopilot({
    projectId,
    getDoc: () => { const l = latest.current; return l.timeline && l.captions && l.audio ? { timeline: l.timeline, effects: l.effects, captions: l.captions, audio: l.audio } : null; },
    getCtx: () => ({ playhead: playheadNow.current, selection }),
    apply: (d: EditDoc, label) => {
      history.current.push(snapshot(), label);
      lastLabel.current = { label, at: 0 };
      dirty.current = true;
      setTimeline(sanitize(d.timeline)); setEffects(d.effects); setCaptions(d.captions); setAudioState(d.audio);
      setSelection([]); force((n) => n + 1);
    },
    seek: (t) => { setPlaying(false); seek(t); }, undo: () => undo(), redo: () => redo(),
    onMedia: () => reloadMedia(), onWords: () => loadWords(), onJobs: refreshJobs,
  });
  const playheadNow = useRef(0); playheadNow.current = playhead;
  const pv = copilot.preview;
  previewing.current = !!pv;
  const shown: EditDoc | null = pv ? (pv.view === "after" ? pv.doc : pv.base) : null;
  const keepCopilot = () => {
    const p = copilot.keep();
    if (!p) return;
    if (pv?.view === "before") seek(0);
    const add = p.marks.slice(0, 200).map((m) => pinMark(p.doc.timeline, m)).filter((x): x is AiPin => !!x);
    setPins((cur) => { const n = [...cur, ...add].slice(-400); savePins(projectId, n); return n; });
  };
  const undoRun = (r: Run) => { if (canUndoRun(r)) { undo(); copilot.markUndone(r.id); } };
  const canUndoRun = (r: Run) => !!history.current.undoLabel && (history.current.undoLabel === `Copilot: ${r.request.slice(0, 48)}` || (r.steps.every((x) => x.op === "command") && r.result?.outcomes.some((o) => history.current.undoLabel === o.summary.slice(0, 60))))
    && r === [...copilot.runs].reverse().find((x) => x.state === "kept" && !x.undone);
  void keptAt;
  const openCopilot = () => { setDock("copilot"); const l = layoutRef.current; if (!l.mediaOpen || l.left < 300) setLayout({ ...l, mediaOpen: true, left: Math.max(l.left, 300) }); };
  // where new scenes start in the footage (once it has been watched)
  const sceneKey = timeline ? timeline.tracks.filter((t) => t.kind === "video").flatMap((t) => t.clips.map((c) => `${c.media_id}${c.start}${c.source_in}${c.source_out}`)).join() : "";
  useEffect(() => {
    const load = () => {
      const tl = latest.current.timeline;
      if (!tl) return;
      fetch(`/api/projects/${projectId}/scenes`, { method: "POST", headers: { "X-RJClip": "1", "Content-Type": "application/json" }, body: JSON.stringify({ timeline: tl }) })
        .then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) { setScenes(d.scenes.map((x: { t: number }) => x.t)); setUnscanned(d.unscanned); } }).catch(() => {});
    };
    const t = setTimeout(load, 400);
    window.addEventListener("rjclip-scenes", load);
    return () => { clearTimeout(t); window.removeEventListener("rjclip-scenes", load); };
  }, [sceneKey, projectId]);

  const setHints = (on: boolean) => { setShowScenes(on); try { localStorage.setItem("cf:hints", on ? "1" : "0"); } catch { /* storage unavailable */ } };
  const findScenes = async () => {
    setScanning(true); setHints(true);
    toast("Watching your footage for scene changes…");
    try { await scanFootage(projectId, ["scenes"]); window.dispatchEvent(new Event("rjclip-scenes")); toast("Scene changes are marked on the video track"); }
    catch (e: any) { toast(e.message, true); } finally { setScanning(false); }
  };

  const setAudio = (next: AudioSettings, label: string) => {
    if (blockedByPreview()) return;
    const now = Date.now();
    if (!(lastLabel.current.label === label && now - lastLabel.current.at < 800)) history.current.push(snapshot(), label);
    lastLabel.current = { label, at: now };
    dirty.current = true; setAudioState(next); force((n) => n + 1);
  };

  const seek = useCallback((t: number) => setPlayhead(Math.max(0, t)), []);
  /** Split targets: selected clips under the playhead, else every unlocked clip under it. */
  const splitTargets = (): string[] => {
    const under = (c: { start: number; source_in: number; source_out: number; speed: number }) =>
      playhead > c.start + 1e-6 && playhead < c.start + (c.source_out - c.source_in) / c.speed - 1e-6;
    const sel = selection.filter((id) => { const r = findClip(timeline!, id); return r && under(r.clip); });
    if (sel.length) return sel;
    return timeline!.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.filter(under).map((c) => c.id));
  };

  const actions = {
    split: () => {
      const ids = splitTargets();
      if (!ids.length) return toast("Move the playhead over a clip to split it", true);
      commit(splitAt(timeline!, ids, playhead), "Split");
    },
    del: (ripple: boolean) => {
      if (!selection.length) return toast("Select a clip first", true);
      if (commit(deleteClips(timeline!, selection, ripple), ripple ? "Ripple delete" : "Delete")) setSelection([]);
    },
    duplicate: () => {
      if (selection.length !== 1) return toast("Select one clip to duplicate", true);
      commit(duplicateClip(timeline!, selection[0]), "Duplicate");
    },
    selectAll: () => setSelection(timeline!.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.map((c) => c.id))),
    /** linked → unlink; otherwise link the selection */
    toggleLink: () => {
      if (!selection.length) return toast("Select clips first", true);
      const anyLinked = selection.some((id) => findClip(timeline!, id)?.clip.link_id);
      if (anyLinked && expandLinked(timeline!, selection).size > 1) {
        if (commit(unlinkClips(timeline!, selection), "Unlink")) toast("Unlinked: picture and sound now move on their own");
      } else if (commit(linkClips(timeline!, selection), "Link")) toast("Linked: these clips now move together");
    },
    marker: () => {
      const r = addMarker(timeline!, playhead) as OpResult & { id?: string };
      if (commit(r, "Add marker") && r.id) { setMarkerSel(r.id); setSelection([]); }
    },
    jumpMarker: (dir: 1 | -1) => {
      const m = markerNear(timeline!, playhead, dir);
      if (!m) return toast(dir > 0 ? "No marker after the playhead" : "No marker before the playhead", true);
      setPlaying(false); seek(m.t); setMarkerSel(m.id);
    },
  };

  // ---------------------------------------------------------------- keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !e.shiftKey && !e.altKey) {   // Phase 22: find a tool
        e.preventDefault(); setShowSearch(true); return;
      }
      const field = el.closest("input, select, textarea, [contenteditable]") as HTMLInputElement | null;
      // typing in a box keeps its keys; a ticked checkbox or a moved slider doesn't swallow Ctrl+Z, S, M…
      const control = field?.tagName === "INPUT" && ["checkbox", "radio", "range", "color", "button"].includes(field.type);
      if (field && !control) return;
      if (control && !(e.ctrlKey || e.metaKey) && [" ", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (titleDraw && (k === "enter" || k === "escape")) {   // finishing / cancelling drawing on the preview
        e.preventDefault();
        if (k === "enter" && titleDraw.kind === "points") finishRoute(); else setTitleDraw(null);
        return;
      }
      if (k === " ") { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === "?") setShowKeys((v) => !v);
      else if (e.key === "/" && !mod) {        // Phase 21: jump to the command box
        e.preventDefault(); openCopilot();
        setTimeout(() => (document.getElementById("rj-command") as HTMLInputElement | null)?.focus(), 50);
      }
      else if (k === "j" && !mod) seek(Math.max(0, playhead - 2));
      else if (k === "k" && !mod) setPlaying(false);
      else if (k === "l" && !mod) setPlaying(true);
      else if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (mod && k === "y") { e.preventDefault(); redo(); }
      else if (mod && k === "d") { e.preventDefault(); actions.duplicate(); }
      else if (mod && k === "s") { e.preventDefault(); dirty.current = true; flush(); }
      else if (k === "s" && !mod) actions.split();
      else if (k === "delete" || k === "backspace") {
        e.preventDefault();
        // a selected marker (and no clips) is what Delete removes
        if (markerSel && !selection.length && timeline!.markers?.some((m) => m.id === markerSel)) { if (commit(removeMarker(timeline!, markerSel), "Delete marker")) setMarkerSel(null); }
        else actions.del(e.shiftKey);
      }
      else if (k === "n" && !mod) setSnapping((s) => !s);
      else if (mod && k === "a") { e.preventDefault(); actions.selectAll(); }
      else if (mod && k === "l") { e.preventDefault(); actions.toggleLink(); }
      else if (k === "m" && !mod) actions.marker();
      else if (e.shiftKey && k === "arrowleft") { e.preventDefault(); actions.jumpMarker(-1); }
      else if (e.shiftKey && k === "arrowright") { e.preventDefault(); actions.jumpMarker(1); }
      else if (k === "arrowleft") { setPlaying(false); seek(playhead - 1 / (project?.output.fps ?? 30)); }
      else if (k === "arrowright") { setPlaying(false); seek(playhead + 1 / (project?.output.fps ?? 30)); }
      else if (k === "home") seek(0);
      else if (k === "end") seek(timelineDuration(timeline!));
      else if (k === "escape") { setSelection([]); setMarkerSel(null); setShowKeys(false); }
      else return;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---------------------------------------------------------------- resize splitter
  const drag = (e: React.PointerEvent, apply: (dx: number, dy: number, l0: Layout) => Layout) => {
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY, l0 = layoutRef.current;
    document.body.classList.add("resizing");
    const mv = (ev: PointerEvent) => setLayout(apply(ev.clientX - x0, ev.clientY - y0, l0));
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", () => {
      window.removeEventListener("pointermove", mv);
      document.body.classList.remove("resizing");
      setLayout(layoutRef.current, true);
    }, { once: true });
  };
  const startResize = (e: React.PointerEvent) => drag(e, (_, dy, l0) => ({ ...l0, timeline: l0.timeline - dy }));
  /** Arrow keys on a divider move it 16 px (Shift: 64 px); Home puts all panels back. */
  const splitKeys = (which: "left" | "right" | "timeline") => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 64 : 16, l = layoutRef.current;
    const d = { ArrowLeft: -step, ArrowRight: step, ArrowUp: step, ArrowDown: -step }[e.key as "ArrowLeft"];
    if (e.key === "Home") { e.preventDefault(); setLayout(defaultLayout(window.innerWidth, window.innerHeight), true); return; }
    if (d === undefined) return;
    e.preventDefault(); e.stopPropagation();
    if (which === "left" && !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    if (which === "right" && !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    if (which === "timeline" && !["ArrowUp", "ArrowDown"].includes(e.key)) return;
    setLayout(which === "left" ? { ...l, left: l.left + d } : which === "right" ? { ...l, right: l.right - d } : { ...l, timeline: l.timeline + d }, true);
  };
  const resetPanels = () => setLayout(defaultLayout(window.innerWidth, window.innerHeight), true);

  /** Tool search: open the tab, unfold the section, scroll to it and flash it. */
  const goToTool = (t: Tool) => {
    if (t.action) {
      const a = t.action;
      if (a === "export") { dirty.current = true; flush().then(() => go(`export/${projectId}`)); }
      else if (a === "marker") actions.marker();
      else if (a === "fit") (document.querySelector("button[title='Fit timeline']") as HTMLButtonElement | null)?.click();
      else if (a === "shortcuts") setShowKeys(true);
      else if (a === "reset-panels") { resetPanels(); toast("Panels back to their normal sizes"); }
      else if (a === "toggle-media") setLayout({ ...layoutRef.current, mediaOpen: !layoutRef.current.mediaOpen }, true);
      else if (a === "theme") toggleTheme();
      else if (a === "tour") setTour(true);
      else if (a === "command") { openCopilot(); setTimeout(() => document.getElementById("rj-command")?.focus(), 60); }
      return;
    }
    if (t.ask) { openCopilot(); copilot.ask(t.ask); return; }
    if (!t.tab) return;
    setRightTab(t.tab);
    let tries = 0;
    const find = () => {
      const root = sideRef.current;
      const want = (t.section ?? "").toLowerCase();
      const sec = root && want ? [...root.querySelectorAll(".insp-section")].find((x) => {
        const h = headingOf(x);
        return h && (h.textContent ?? "").trim().toLowerCase() === want;
      }) : null;
      if (!sec) {
        if (tries++ < 8) { setTimeout(find, 60); return; }
        if (t.needsClip) toast("Select a clip on the timeline first: this is in the Clip tab for the selected clip");
        return;
      }
      fold.unfold(sectionKey(t.tab!, headingOf(sec)!));
      setTimeout(() => {
        sec.scrollIntoView({ block: "start", behavior: "smooth" });
        sec.classList.remove("section-flash"); void (sec as HTMLElement).offsetWidth; sec.classList.add("section-flash");
        (sec.querySelector("input, select, button:not([role=button])") as HTMLElement | null)?.focus({ preventScroll: true });
      }, 30);
    };
    setTimeout(find, 30);
  };

  const capDoc = shown ?? (timeline && captions ? { timeline, effects, captions } : null);
  const captionPreview = useMemo(() => (capDoc?.captions.enabled && byMedia
    ? { chunks: captionChunks(capDoc.timeline, capDoc.effects, byMedia, capDoc.captions), settings: capDoc.captions } : null), [capDoc?.timeline, capDoc?.effects, byMedia, capDoc?.captions]);
  const dockTabs = (
    <div className="dock-tabs" role="tablist" aria-label="Left panel">
      <button role="tab" aria-selected={dock === "media"} className={dock === "media" ? "on" : ""} onClick={() => setDock("media")}>Media</button>
      <button role="tab" aria-selected={dock === "copilot"} className={"cp" + (dock === "copilot" ? " on" : "")} onClick={openCopilot}><CopilotMark size={13} busy={copilot.busy} />Copilot</button>
    </div>
  );

  if (loadError) return <div className="page"><h1>Can't open project</h1><p className="muted">{loadError}</p><a href="#/projects">Back to projects</a></div>;
  if (!project || !timeline) return <div className="page muted">Loading project…</div>;

  const usedIds = new Set(timeline.tracks.flatMap((t) => t.clips.map((c) => c.media_id)));
  const missing = project.missing_media?.length ?? 0;

  const selLinked = selection.length > 0 && selection.some((id) => findClip(timeline, id)?.clip.link_id) && expandLinked(timeline, selection).size > 1;
  const mk = markerSel ? (timeline.markers ?? []).find((m) => m.id === markerSel) : undefined;
  const markerBar = mk && (
    <div className="row marker-bar" data-testid="marker-bar" style={{ gap: 8, flex: 1, minWidth: 0 }}>
      <Icon name="marker" size={15} />
      <span className="dim" style={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>Marker at {fmtTime(mk.t)}</span>
      <input aria-label="Marker name" placeholder="Name (used as the chapter title)" value={mk.label} maxLength={100} style={{ flex: "1 1 160px", minWidth: 0, maxWidth: 320 }}
        onChange={(e) => commit(updateMarker(timeline, mk.id, { label: e.target.value }), "Rename marker", true)}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur(); }} />
      {MARKER_COLORS.map((c) => (
        <button key={c} className="swatch" aria-label={`Colour ${c}`} title={c} onClick={() => commit(updateMarker(timeline, mk.id, { color: c }), "Marker colour")}
          style={{ width: 18, height: 18, borderRadius: 4, background: c, border: mk.color === c ? "2px solid var(--text)" : "1px solid var(--line)", padding: 0, cursor: "pointer" }} />
      ))}
      <button className="btn sm ghost" title="Move the marker to the playhead" onClick={() => commit(updateMarker(timeline, mk.id, { t: playhead }), "Move marker")}>To playhead</button>
      <button className="btn sm ghost" onClick={() => { if (commit(removeMarker(timeline, mk.id), "Delete marker")) setMarkerSel(null); }}><Icon name="trash" size={14} />Delete</button>
      <span className="spacer" />
      <button className="btn sm" onClick={() => setMarkerSel(null)}>Done</button>
    </div>
  );
  const toolbar = markerBar || (
    <>
      <button className="btn icon ghost" title={`Undo${history.current.undoLabel ? ": " + history.current.undoLabel : ""} (Ctrl+Z)`} disabled={!history.current.canUndo} onClick={undo}><Icon name="undo" /></button>
      <button className="btn icon ghost" title={`Redo${history.current.redoLabel ? ": " + history.current.redoLabel : ""} (Ctrl+Shift+Z)`} disabled={!history.current.canRedo} onClick={redo}><Icon name="redo" /></button>
      <span className="tl-sep" />
      <button className="btn sm ghost" title="Split at playhead (S)" onClick={actions.split}><Icon name="scissors" size={14} />Split</button>
      <button className="btn sm ghost" title="Delete (Del)" disabled={!selection.length} onClick={() => actions.del(false)}><Icon name="trash" size={14} />Delete</button>
      <button className="btn sm ghost" title="Delete and close the gap (Shift+Del)" disabled={!selection.length} onClick={() => actions.del(true)}><Icon name="ripple" size={14} />Ripple delete</button>
      <button className="btn sm ghost" title="Duplicate (Ctrl+D)" aria-label="Duplicate" disabled={selection.length !== 1} onClick={actions.duplicate}><Icon name="copy" size={14} /><span className="lbl">Duplicate</span></button>
      <button className="btn sm ghost" disabled={!selection.length} onClick={actions.toggleLink} aria-label={selLinked ? "Unlink" : "Link"}
        title={selLinked ? "Unlink picture and sound so they move on their own (Ctrl+L)" : "Link the selected clips so they move together (Ctrl+L)"}>
        <Icon name={selLinked ? "unlink" : "link"} size={14} /><span className="lbl">{selLinked ? "Unlink" : "Link"}</span></button>
      <button className="btn sm ghost" title="Add a marker at the playhead (M). Shift+← / → jumps between markers" aria-label="Marker" onClick={actions.marker}><Icon name="marker" size={14} /><span className="lbl">Marker</span></button>
      <button className={"btn sm" + (snapping ? " on" : " ghost")} title="Snapping (N) — hold Alt while dragging to bypass" onClick={() => setSnapping(!snapping)}><Icon name="magnet" size={14} />Snap</button>
      <select className="btn sm ghost" value="" aria-label="Smooth jump cuts" title="Hide the jump where talking was cut out of one shot"
        onChange={(e) => { if (e.target.value) smoothCuts(e.target.value as JumpCutMode); }}>
        <option value="">Smooth jump cuts…</option>
        <option value="punch">Zoom punch-in (alternate)</option>
        <option value="blend">Quick blend</option>
        <option value="whip">Whip pan</option>
        <option value="off">Plain cuts (undo smoothing)</option>
      </select>
      <span className="tl-sep" />
      <button className="btn sm ghost" title="Add a video track" aria-label="Video track" onClick={() => commit(addTrack(timeline, "video"), "Add video track")}><Icon name="plus" size={14} /><span className="lbl">Video track</span></button>
      <button className="btn sm ghost" title="Add an audio track" aria-label="Audio track" onClick={() => commit(addTrack(timeline, "audio"), "Add audio track")}><Icon name="plus" size={14} /><span className="lbl">Audio track</span></button>
      <span className="spacer" />
      <button className="btn icon ghost" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => setShowKeys(true)}><Icon name="keyboard" size={15} /></button>
      <button className={"btn icon ghost" + (showScenes && unscanned?.length === 0 ? " lit" : "")} aria-label="Scene changes and copilot marks" aria-pressed={showScenes && unscanned?.length === 0} disabled={scanning || !unscanned}
        title={scanning ? "Watching your footage for scene changes…" : unscanned?.length ? "Find where new scenes start in your footage" : showScenes ? "Hide scene changes and copilot marks" : "Show scene changes and copilot marks"}
        onClick={() => { if (unscanned?.length) findScenes(); else setHints(!showScenes); }}><Icon name="scene" size={15} />{scanning && <span className="dot busy" />}</button>
      <button className="btn icon ghost" title={`Track height: ${{ S: "small", M: "medium", L: "large" }[tlSize]} (click to change)`} aria-label="Track height" data-testid="track-size" onClick={() => setTlSize({ S: "M", M: "L", L: "S" }[tlSize] ?? "M")}><Icon name="rows" size={15} /></button>
      <button className="btn icon ghost" title="Zoom out" onClick={() => setPps(Math.max(MIN_PPS, pps / 1.4))}><Icon name="zoomout" size={15} /></button>
      <input type="range" min={0} max={1} step={0.001} style={{ width: 110 }} title="Zoom (Ctrl + mouse wheel)"
        aria-label="Zoom" value={Math.log(pps / MIN_PPS) / Math.log(800 / MIN_PPS)} onChange={(e) => setPps(MIN_PPS * Math.pow(800 / MIN_PPS, +e.target.value))} />
      <button className="btn icon ghost" title="Zoom in" onClick={() => setPps(Math.min(800, pps * 1.4))}><Icon name="zoomin" size={15} /></button>
      <button className="btn icon ghost" title="Fit timeline" onClick={() => { const d = timelineDuration(timeline); if (d > 0) setPps(Math.max(MIN_PPS, Math.min(800, ((document.querySelector(".tl-scroll")?.clientWidth ?? window.innerWidth - 240) - 16) / (d * 1.1)))); }}><Icon name="fit" size={15} /></button>
    </>
  );

  return (
    <div className="editor" style={{ ["--tl-h" as any]: `${tlHeight}px` }}>
      <div className="ed-top">
        <input className="ed-title" defaultValue={project.name} aria-label="Project name"
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          onBlur={async (e) => {
            const v = e.target.value.trim();
            if (!v || v === project.name) { e.target.value = project.name; return; }
            try { const p = await api.rename(projectId, v); setProject((c) => (c ? { ...c, name: p.name } : c)); }
            catch (err: any) { toast(err.message, true); e.target.value = project.name; }
          }} />
        <span className="save-state">
          <span className={"dot" + (save === "saved" ? "" : save === "error" || save === "conflict" ? " bad" : " busy")} />
          {{ saved: "All changes saved", pending: "Unsaved changes…", saving: "Saving…", error: "Save failed — retrying", conflict: "Changed elsewhere" }[save]}
        </span>
        {missing > 0 && <span className="chip err" title="Media panel → Find file to relink">{missing} media file(s) missing</span>}
        <AskBar copilot={copilot} onOpen={openCopilot} />
        <button className="btn sm ghost tool-search-btn" title="Find a tool (Ctrl+K)" aria-label="Find a tool" onClick={() => setShowSearch(true)}>
          <Icon name="search" size={14} /><span className="lbl">Find a tool</span><kbd className="kbd">Ctrl K</kbd></button>
        {jobs.filter((j) => j.kind === "render" && (j.status === "running" || j.status === "queued")).map((j) => (
          <span key={j.id} className="chip run">Exporting {j.progress != null ? `${Math.round(j.progress * 100)}%` : "…"}</span>
        ))}
        <button className="btn primary" data-tour="export" onClick={() => { dirty.current = true; flush().then(() => go(`export/${projectId}`)); }}>
          <Icon name="export" />Export
        </button>
      </div>
      {save === "conflict" && (
        <div className="banner err" style={{ position: "absolute", top: 46, left: 62, right: 0, zIndex: 20 }}>
          This project was changed in another window or tab. Your latest edits here were not saved.
          <button className="btn sm" onClick={() => window.location.reload()}>Reload project</button>
        </div>
      )}
      {save === "error" && saveError && (
        <div className="banner" style={{ position: "absolute", top: 46, left: 62, right: 0, zIndex: 20 }}>{saveError}</div>
      )}
      <div className="ed-mid" style={{ gridTemplateColumns: columns(layout) }}>
        {layout.mediaOpen && <div className="vsplit" role="separator" aria-orientation="vertical" aria-label="Resize the media panel" tabIndex={0}
          title="Drag to resize (double-click: back to normal)" style={{ left: layout.left - 3 }}
          onPointerDown={(e) => drag(e, (dx, _, l0) => ({ ...l0, left: l0.left + dx }))} onDoubleClick={resetPanels} onKeyDown={splitKeys("left")} />}
        <div className="vsplit" role="separator" aria-orientation="vertical" aria-label="Resize the tool panel" tabIndex={0}
          title="Drag to resize (double-click: back to normal)" style={{ right: layout.right - 3 }}
          onPointerDown={(e) => drag(e, (dx, _, l0) => ({ ...l0, right: l0.right - dx }))} onDoubleClick={resetPanels} onKeyDown={splitKeys("right")} />
        {layout.mediaOpen && dock === "copilot" ? (
          <CopilotPanel copilot={copilot} tabs={dockTabs} doc={{ timeline, effects, captions: captions!, audio: audio! }} byMedia={byMedia} seek={(t) => { setPlaying(false); seek(t); }}
            keep={keepCopilot} undoRun={undoRun} canUndo={canUndoRun} onClose={() => setLayout({ ...layoutRef.current, mediaOpen: false }, true)} />
        ) : <MediaLibrary project={project} jobs={jobs} usedIds={usedIds} tabs={dockTabs}
          open={layout.mediaOpen} onToggle={() => setLayout({ ...layoutRef.current, mediaOpen: !layoutRef.current.mediaOpen }, true)}
          onAdd={(m) => commit(addMedia(timeline, m), "Add clip")}
          onChanged={() => { reloadMedia(); refreshJobs(); }} />}
        <Monitor projectId={projectId} timeline={shown?.timeline ?? timeline} media={media} output={project.output} effects={shown?.effects ?? effects}
          note={pv ? <div className="pv-flag" data-testid="preview-flag"><CopilotMark size={13} />{pv.view === "after" ? "Preview of the copilot's edit" : "Before the edit"}<span className="seg" role="group" aria-label="Show on the preview">
            {(["before", "after"] as const).map((v) => <button key={v} aria-pressed={pv.view === v} onClick={() => copilot.setView(v)}>{v === "before" ? "Before" : "After"}</button>)}</span>
            <button className="btn sm ghost" onClick={copilot.discard} disabled={copilot.busy}>Discard</button><button className="btn sm keep" onClick={keepCopilot} disabled={copilot.busy}>Keep</button></div> : null} facecam={facecam} fxVolume={audio?.fx_volume ?? 1}
          drawBox={rightTab === "blur" && drawing ? drawing.onBox : rightTab === "text" && titleDraw?.kind === "box" ? (b) => {
            commit(updateTitle(timeline, titleDraw.id, { x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h }), "Highlighter box");
            setTitleDraw(null);
          } : null}
          drawMessage={titleDraw?.kind === "box" ? "Drag over what to highlight" : undefined}
          pickPoints={rightTab === "text" && titleDraw?.kind === "points" ? {
            points: titleDraw.points,
            onPoint: (x, y) => setTitleDraw((d) => (d && d.points.length < 20 ? { ...d, points: [...d.points, [x, y]] } : d)),
            onDone: finishRoute,
          } : null}
          lightPreview={lightPreview} onLightPreview={toggleLightPreview}
          captions={captionPreview}
          watermark={project?.watermark ?? null}
          titleSel={rightTab === "text" ? overlaySel : null}
          pictureSel={rightTab === "text" ? overlaySel : null}
          onPicture={(id, ch) => {
            if (overlaySel !== id) setOverlaySel(id);
            if (rightTab !== "text") setRightTab("text");
            if (!ch) { setPlaying(false); return; }
            const cur = latest.current.timeline!.overlays!.find((o) => o.id === id);
            if (!cur) return;
            const u = Math.max(0, Math.min(cur.duration, playhead - cur.start));
            let tl = latest.current.timeline!, bad: string | undefined;
            for (const [k, v] of Object.entries(ch) as [string, number][]) {
              // a keyframed property gets a key here; anything else just changes
              const r = k !== "size" && cur.keyframes[k as "x"]?.length ? setOverlayKey(tl, id, k as "x", u, v) : updateOverlay(tl, id, { [k]: v });
              if (r.error !== undefined) bad = r.error; else tl = r.timeline;
            }
            commit(bad ? { error: bad } : { timeline: tl }, "size" in ch ? "Resize picture" : "rotation" in ch ? "Turn picture" : "Move picture", true);
          }}
          onTitleMove={(id, x, y, done) => {
            const r = updateTitle(timeline, id, { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 });
            void done;
            commit(r, "Move title", true);  // one undo step for the whole drag
          }}
          playhead={playhead} setPlayhead={setPlayhead} playing={playing} setPlaying={setPlaying} />
        <div className="pane side" ref={sideRef}>
          <div className="side-tabs" role="tablist" aria-orientation="vertical">
            {([
              ["clip", "sliders", "Clip", "Selected clip: speed, volume, position, colour, keyframes, transition"],
              ["fx", "wand", "FX", "Effects, bleeps, captions, audio"],
              ["text", "text", "Text", "Titles"],
              ["script", "script", "Script", "Edit by transcript; remove filler words and retakes"],
              ["blur", "blur", "Blur", "Privacy blur"],
              ["beat", "music", "Music", "Background music and beat sync"],
              ["cam", "webcam", "Cam", "Face cam"],
              ["ai", "ai", "AI", "Hook checker, B-roll from your clips, voiceover"],
              ["history", "undo", "Saves", "Saved versions (history)"],
            ] as const).map(([id, icon, label, tip]) => (
              <button key={id} role="tab" aria-selected={rightTab === id} aria-label={id === "fx" ? "Effects" : id === "cam" ? "Face cam" : id === "history" ? "History" : label}
                className={"side-tab" + (rightTab === id ? " on" : "") + (id === "clip" && rightTab !== "clip" && selection.length > 0 ? " attn" : "")}
                title={id === "clip" && rightTab !== "clip" && selection.length > 0 ? "The selected clip's settings are here" : tip} onClick={() => setRightTab(id)}>
                <Icon name={icon} size={18} /><span>{label}</span>{id === "fx" && effects.length > 0 && <span className="count">{effects.length}</span>}
              </button>
            ))}
          </div>
          {rightTab === "beat" ? (
            <BeatPanel projectId={projectId} timeline={timeline} media={media} commit={commit} beats={beats} setBeats={setBeats}
              showBeats={showBeats} setShowBeats={setShowBeats}
              top={<><MusicSection projectId={projectId} timeline={timeline} media={media} playhead={playhead} seek={(t) => { setPlaying(false); seek(t); }}
                commit={commit} audio={audio!} setAudio={setAudio} onImported={async () => { await reloadMedia(); refreshJobs(); }} />
                <MixerSection timeline={timeline} commit={commit} audio={audio!} setAudio={setAudio} /></>} />
          ) : rightTab === "blur" ? (
            <BlurPanel projectId={projectId} timeline={timeline} playhead={playhead} seek={(t) => { setPlaying(false); seek(t); }}
              commit={commit} drawing={drawing} setDrawing={setDrawing} jobs={jobs} onJobs={refreshJobs} sel={overlaySel} setSel={setOverlaySel} />
          ) : rightTab === "text" ? (
            <TitlesPanel timeline={timeline} playhead={playhead} seek={(t) => { setPlaying(false); seek(t); }} commit={commit} sel={overlaySel} setSel={setOverlaySel}
              drawingFor={titleDraw?.id ?? null}
              onDraw={(id, kind) => { setPlaying(false); setTitleDraw(kind ? { id, kind, points: [] } : null); }}
              top={<BrandApply projectId={projectId} timeline={timeline} captions={captions!} watermarkOn={!!project?.watermark}
                commit={commit} setCaptions={(c, label) => setFx(effects, c, label)}
                onWatermark={() => { reloadMedia(); }} onMediaAdded={async () => { await reloadMedia(); refreshJobs(); }} />}
              bottom={<><PictureOverlayPanel projectId={projectId} timeline={timeline} playhead={playhead} commit={commit} seek={(t) => { setPlaying(false); seek(t); }}
                sel={overlaySel} setSel={setOverlaySel} /><NameTagsPanel timeline={timeline} commit={commit} /></>} />
          ) : rightTab === "script" ? (
            <ScriptPanel timeline={timeline} playhead={playhead} playing={playing} byMedia={byMedia} onFixWord={fixWord}
              seek={(t) => { setPlaying(false); seek(t); }} openEffects={() => setRightTab("fx")}
              onCut={(ranges, label) => commit(cutRanges(timeline, ranges), label)} />
          ) : rightTab === "cam" ? (
            <FaceCamPanel projectId={projectId} project={project} timeline={timeline} media={media} output={project.output}
              facecam={facecam} setFacecam={setFacecam} playhead={playhead} seek={(t) => { setPlaying(false); seek(t); }}
              jobs={jobs} onJobs={() => { refreshJobs(); setTimeout(reloadMedia, 600); }} />
          ) : rightTab === "ai" ? (
            <SmartPanel projectId={projectId} timeline={timeline} playhead={playhead} seek={(t) => { setPlaying(false); seek(t); }}
              effects={effects} addEffects={(list, label) => setFx([...effects, ...list], captions!, label)} onPacing={setSlow}
              commit={commit} jobs={jobs} onJobs={refreshJobs} onMediaAdded={async () => { await reloadMedia(); refreshJobs(); }}
              saved={!dirty.current && save === "saved"}
              top={<>
                <MulticamPanel projectId={projectId} timeline={timeline} media={media} selection={selection} commit={commit}
                  jobs={jobs} onJobs={refreshJobs} saved={!dirty.current && save === "saved"} /></>} />
          ) : rightTab === "history" ? (
            <HistoryPanel projectId={projectId} beforeChange={flushNow} onRestored={onRestored} revision={editRev.current} />
          ) : rightTab === "clip" ? (
            <Inspector timeline={timeline} media={media} selection={selection} playhead={playhead} seek={(t) => { setPlaying(false); seek(t); }}
              onPatch={(id, patch: ClipPatch, label) => commit(updateClip(timeline, id, patch), label, true)}
              autoColor={(mid) => <AutoColor projectId={projectId} timeline={timeline} media={media} mediaId={mid} commit={commit}
                saved={!dirty.current && save === "saved"} />}
              onTrim={(id, edge, t) => commit(trimEdge(timeline, id, edge, t, media), "Trim clip")}
              onMove={(id, s) => commit(moveClip(timeline, id, s), "Move clip")}
              onTransition={(id, tr) => commit(setTransition(timeline, id, tr), tr ? "Set transition" : "Remove transition")}
              extra={<ProTools projectId={projectId} timeline={timeline} media={media} selection={selection} playhead={playhead}
                W={project!.output.width} H={project!.output.height} commit={commit}
                onPatch={(id, patch: ClipPatch, label) => commit(updateClip(timeline, id, patch), label, true)}
                onMediaAdded={async () => { await reloadMedia(); refreshJobs(); }} />}
              onFades={(id, a, b) => commit(setFades(timeline, id, a, b), "Fades")} />
          ) : captions && audio && (
            <EffectsPanel projectId={projectId} timeline={timeline} effects={effects} captions={captions} playhead={playhead}
              audio={audio} setAudio={setAudio}
              jobs={jobs} onJobs={refreshJobs} setFx={setFx} seek={(t) => { setPlaying(false); seek(t); }} />
          )}
        </div>
      </div>
      {showKeys && <ShortcutSheet onClose={() => setShowKeys(false)} />}
      {tour && <Tour onClose={() => setTour(false)} />}
      {showSearch && <ToolSearch onClose={() => setShowSearch(false)} onPick={goToTool} />}
      <div className="splitter" role="separator" aria-orientation="horizontal" aria-label="Resize the timeline" tabIndex={0}
        title="Drag to resize (double-click: back to normal)" onPointerDown={startResize} onDoubleClick={resetPanels} onKeyDown={splitKeys("timeline")} />
      <TimelineView projectId={projectId} timeline={shown?.timeline ?? timeline} media={media} selection={selection} size={tlSize}
        effects={shown?.effects ?? effects} fxColor={FX_COLOR} onEffect={(e, label) => setFx(effects.map((x) => (x.id === e.id ? e : x)), captions!, label)}
        onEffectOpen={(e) => { setRightTab("fx"); setTimeout(() => { const el = document.querySelector(`[data-effect="${e.id}"]`); el?.scrollIntoView({ block: "center", behavior: "smooth" }); el?.classList.remove("section-flash"); void (el as HTMLElement | null)?.offsetWidth; el?.classList.add("section-flash"); }, 120); }}
        captions={captionPreview?.chunks ?? null} onCaption={(c) => { setPlaying(false); seek(c.start + 0.01); setRightTab("script"); }}
        scenes={showScenes && !pv ? scenes : []} preview={pv ? { marks: pv.marks, view: pv.view } : null}
        aiPins={showScenes ? pins.map((x) => ({ t: pinnedAt(timeline, x), tone: x.tone, label: x.label })).filter((x): x is { t: number; tone: AiPin["tone"]; label: string } => x.t !== null) : []}
        setSelection={(sel) => {
          setSelection(sel);
          if (sel.length) setMarkerSel(null);
        }}
        userMarkers={(shown?.timeline ?? timeline).markers ?? []} markerSel={markerSel}
        onMarkerSelect={(id) => { setMarkerSel(id); setSelection([]); setOverlaySel(null); }}
        playhead={playhead} seek={(t) => { seek(t); }} playing={playing} pps={pps} setPps={setPps} snapping={snapping}
        commit={(r, l) => { commit(r, l); force((n) => n + 1); }}
        onDropMedia={(mid, time, trackId) => {
          const m = media[mid];
          if (!m) return;
          const tr = timeline.tracks.find((t) => t.id === trackId);
          commit(addMedia(timeline, m, time, tr?.kind === "video" ? trackId : undefined), "Add clip");
        }}
        onTrackToggle={(id, flag) => commit(toggleTrack(timeline, id, flag), `Toggle ${flag}`)}
        onTrackRole={(id, role) => commit(setTrackRole(timeline, id, role), role === "music" ? "Set music track" : role === "narration" ? "Set narration track" : "Set dialogue track")}
        onRemoveTrack={(id) => commit(removeTrack(timeline, id), "Remove track")}
        slow={slow}
        markers={[
          ...(showBeats ? beatTimes(timeline, Object.fromEntries(Object.entries(beats).map(([k, v]) => [k, v.beats]))).map((t) => ({ t, color: "#2bb38a", title: "beat" })) : []),
        ] as any}
        overlaySel={overlaySel} onOverlaySelect={(kind, id) => { setOverlaySel(id); setRightTab(kind === "blur" ? "blur" : "text"); }}
        toolbar={toolbar} />
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ["Space", "Play / pause"], ["J / K / L", "Back 2 s / pause / play"], ["← / →", "Previous / next frame"],
  ["Home / End", "Go to start / end"], ["S", "Split at the playhead"], ["Delete", "Delete selected clip(s)"],
  ["Shift + Delete", "Ripple delete (close the gap)"], ["Ctrl + D", "Duplicate clip"], ["Ctrl + Z", "Undo"],
  ["Ctrl + Shift + Z / Ctrl + Y", "Redo"], ["Ctrl + S", "Save now"], ["N", "Snapping on / off"],
  ["Ctrl + mouse wheel", "Zoom the timeline"], ["Alt while dragging", "Drag without snapping"],
  ["Ctrl + A", "Select every clip"], ["Ctrl + L", "Link / unlink picture and sound"],
  ["Shift-click / Ctrl-click", "Select several clips (drag one to move them all)"],
  ["M", "Add a marker at the playhead"], ["Shift + ← / →", "Previous / next marker"],
  ["Script tab: Delete", "Cut the selected words"], ["Esc", "Clear selection / close this"], ["?", "Show this list"], ["Ctrl+K", "Find a tool"], ["/", "Type a command (AI tab)"],
];

function ShortcutSheet({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-bg" onClick={onClose} data-testid="shortcuts">
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 460 }}>
        <div className="row"><h2 style={{ margin: 0 }}>Keyboard shortcuts</h2><span className="spacer" />
          <button className="btn icon ghost" aria-label="Close" onClick={onClose}><Icon name="x" /></button></div>
        <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 16px", marginTop: 12, fontSize: 13 }}>
          {SHORTCUTS.map(([k, what]) => (
            <React.Fragment key={k}><span className="kbd">{k}</span><span>{what}</span></React.Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}
