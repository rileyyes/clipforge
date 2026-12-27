import React, { useRef, useState } from "react";
import { api, fmtBytes, fmtTime, relinkMedia, thumbUrl, uploadMedia, type Job } from "../api";
import type { MediaAsset, Project } from "../timeline/types";
import { ACCEPT } from "../pages/Dashboard";
import { SkimThumb } from "./ClipArt";
import { Icon, useToast } from "./ui";

type Upload = { key: string; name: string; progress: number; phase: "uploading" | "checking" };

export default function MediaLibrary({ project, jobs, usedIds, onAdd, onChanged, open = true, onToggle, tabs }: {
  /** the dock's tabs (Media, Copilot), shown as this panel's heading */
  tabs?: React.ReactNode;
  project: Project; jobs: Job[]; usedIds: Set<string>;
  onAdd: (m: MediaAsset) => void; onChanged: () => void;
  /** Phase 22: folded away to a thin strip */
  open?: boolean; onToggle?: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [kind, setKind] = useState<"all" | "video" | "audio">("all");
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const relinkRef = useRef<HTMLInputElement>(null);
  const [relinkFor, setRelinkFor] = useState<MediaAsset | null>(null);

  const relink = async (m: MediaAsset, file: File) => {
    const key = "r" + Math.random().toString(36).slice(2);
    setUploads((u) => [...u, { key, name: `Relinking ${m.original_name} → ${file.name}`, progress: 0, phase: "uploading" }]);
    try {
      const r = await relinkMedia(project.id, m.id, file, (p) =>
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p, phase: p >= 1 ? "checking" : "uploading" } : x))));
      toast(r.note ? `Relinked to ${file.name}. ${r.note}` : `Relinked: ${m.original_name} found again (${file.name})`, !!r.note);
      onChanged();
    } catch (e: any) {
      toast(`Couldn't relink to ${file.name}: ${e.message}`, true);
    } finally {
      setUploads((u) => u.filter((x) => x.key !== key));
    }
  };
  const toast = useToast();

  const upload = async (files: FileList | File[]) => {
    for (const file of Array.from(files)) {
      const key = Math.random().toString(36).slice(2);
      setUploads((u) => [...u, { key, name: file.name, progress: 0, phase: "uploading" }]);
      try {
        const r = await uploadMedia(project.id, file, (p) =>
          setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p, phase: p >= 1 ? "checking" : "uploading" } : x))));
        toast(r.duplicate ? `${file.name} is already in this project` : `Imported ${file.name}`);
        onChanged();
      } catch (e: any) {
        toast(`${file.name}: ${e.message}`, true);
      } finally {
        setUploads((u) => u.filter((x) => x.key !== key));
      }
    }
  };

  const preparing = (m: MediaAsset) =>
    jobs.find((j) => j.kind === "derive_media" && j.params.media_id === m.id && (j.status === "running" || j.status === "queued"));
  const missing = new Set(project.missing_media ?? []);

  if (!open) return (
    <div className="pane media-strip" data-testid="media-strip">
      <button className="btn icon ghost" title="Show the media panel" aria-label="Show the media panel" onClick={onToggle}><Icon name="chevron" size={14} /></button>
      <span className="media-strip-label">Media · {project.media.length}</span>
    </div>
  );
  const q = filter.trim().toLowerCase();
  const shown = project.media.filter((m) => (kind === "all" || (kind === "video" ? m.has_video : !m.has_video))
    && (!q || m.original_name.toLowerCase().includes(q)));
  return (
    <div className="pane media-pane">
      <div className="pane-head">{tabs ?? "Media"} <span className="spacer" />
        <button className="btn sm" aria-label="Import" title="Import video, audio or pictures" onClick={() => fileRef.current?.click()}><Icon name="upload" size={14} /><span className="lbl">Import</span></button>
        {onToggle && <button className="btn icon ghost xs" title="Hide the media panel (more room for the preview)" aria-label="Hide the media panel"
          onClick={onToggle} style={{ transform: "scaleX(-1)" }}><Icon name="chevron" size={14} /></button>}
      </div>
      <div className="pane-body"
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); } }}>
        <input ref={fileRef} type="file" accept={ACCEPT} multiple hidden
          onChange={(e) => { const f = e.target.files; if (f?.length) upload(Array.from(f)); e.target.value = ""; }} />
        <input ref={relinkRef} type="file" accept={ACCEPT} hidden data-testid="relink-input"
          onChange={(e) => { const f = e.target.files?.[0]; if (f && relinkFor) relink(relinkFor, f); e.target.value = ""; setRelinkFor(null); }} />
        {missing.size > 0 && (
          <div className="relink-note" data-testid="missing-note">
            <Icon name="warn" size={14} /> {missing.size === 1 ? "A file this project uses is" : `${missing.size} files this project uses are`} missing
            from the project folder. Click <b>Find file</b> and pick the same recording (it can have a new name) to bring it back.
          </div>
        )}
        {uploads.map((u) => (
          <div key={u.key} className="upload-row">
            <div className="row"><span className="ellipsis grow">{u.name}</span>
              <span className="muted mono">{u.phase === "checking" ? "checking…" : `${Math.round(u.progress * 100)}%`}</span></div>
            <div className={"bar" + (u.phase === "checking" ? " indeterminate" : "")}><div style={{ width: `${u.progress * 100}%` }} /></div>
          </div>
        ))}
        {project.media.length === 0 && uploads.length === 0 && (
          <div className={"dropzone" + (over ? " over" : "")} onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={22} /><div style={{ marginTop: 6 }}>Drop video or audio here</div>
            <div className="dim" style={{ fontSize: 11, marginTop: 4 }}>MP4, MOV, MKV, WebM, AVI, MP3, WAV, M4A…</div>
          </div>
        )}
        {project.media.length > 4 && (
          <div className="media-filter" data-testid="media-filter">
            <input type="search" aria-label="Find media" placeholder="Find…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            {(["all", "video", "audio"] as const).map((k) => (
              <button key={k} className={"btn xs" + (kind === k ? " on" : " ghost")} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {k === "all" ? "All" : k === "video" ? "Video" : "Audio"}</button>))}
          </div>
        )}
        {project.media.length > 0 && !shown.length && <div className="dim" style={{ fontSize: 12, padding: 8 }}>Nothing matches.</div>}
        <div className="media-list">
        {shown.map((m) => {
          const prep = preparing(m);
          return (
            <div key={m.id} className="media-item" draggable title="Drag onto the timeline, or double-click to append"
              onDragStart={(e) => { e.dataTransfer.setData("application/x-rjclip-media", m.id); e.dataTransfer.effectAllowed = "copy"; }}
              onDoubleClick={() => onAdd(m)}>
              {m.has_video && !missing.has(m.id) ? (
                <SkimThumb pid={project.id} mid={m.id} duration={m.duration} poster={m.thumbnail ? thumbUrl(project.id, m.id) : undefined}>{!m.thumbnail && <Icon name="film" size={20} />}</SkimThumb>
              ) : (
                <div className={"media-thumb" + (m.has_video ? "" : " sound")}>
                  <Icon name={m.has_video ? "film" : "music"} size={20} /><span className="dur mono">{fmtTime(m.duration, false)}</span>
                </div>)}
              <div className="media-info">
                <div className="ellipsis" style={{ fontWeight: 600 }} title={m.original_name}>{m.original_name}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {m.has_video ? `${m.width}×${m.height} · ${m.fps ? Math.round(m.fps * 100) / 100 : "?"} fps` : `${m.sample_rate ? `${Math.round(m.sample_rate / 100) / 10} kHz` : "Sound"}${m.channels === 1 ? " mono" : m.channels === 2 ? " stereo" : ""}`}
                  {" · "}{fmtBytes(m.size_bytes)}
                </div>
                <div className="row" style={{ gap: 4, flexWrap: "wrap" }}>
                  {missing.has(m.id) && <span className="chip err">file missing</span>}
                  {missing.has(m.id) && (
                    <button className="btn sm" title="Pick the same recording from your computer to relink it" data-testid="relink-btn"
                      onClick={() => { setRelinkFor(m); relinkRef.current?.click(); }}><Icon name="link" size={13} />Find file</button>
                  )}
                  {prep && <span className="chip run">{prep.stage}{prep.progress != null ? ` ${Math.round(prep.progress * 100)}%` : "…"}</span>}
                  {m.variable_frame_rate && <span className="chip warn" title="Variable frame rate is converted to constant on export">VFR</span>}
                  {usedIds.has(m.id) && <span className="chip">in use</span>}
                  <span className="spacer" />
                  <button className="btn sm ghost" title="Rebuild thumbnail and detailed waveform" disabled={!!prep} onClick={async () => {
                    try { await api.rebuildPreviews(project.id, m.id); onChanged(); } catch (e: any) { toast(e.message, true); }
                  }}><Icon name="retry" size={14} /></button>
                  <button className="btn sm ghost" title="Add to end of timeline" onClick={() => onAdd(m)}><Icon name="plus" size={14} /></button>
                  {!usedIds.has(m.id) && (
                    <button className="btn sm ghost danger" title="Remove from project" onClick={async () => {
                      if (!confirm(`Remove ${m.original_name} from this project?`)) return;
                      try { await api.deleteMedia(project.id, m.id); onChanged(); } catch (e: any) { toast(e.message, true); }
                    }}><Icon name="trash" size={14} /></button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        </div>
        {project.media.length > 0 && (
          <div className={"dropzone small" + (over ? " over" : "")} onClick={() => fileRef.current?.click()} data-testid="media-drop-more">
            <Icon name="upload" size={16} /><span>Drop more files here, or click to import</span>
          </div>
        )}
      </div>
    </div>
  );
}
