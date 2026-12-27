import React, { useEffect, useMemo, useRef, useState } from "react";
import { fmtLen, notices, STEP_ICON, STEP_NAME, SUGGESTIONS, type EditDoc, type Mark, type Notice, type PlanResult } from "../timeline/copilot";
import { isOutcome, type Copilot, type Run } from "../useCopilot";
import { fmtTime } from "../api";
import { Icon } from "./ui";

/** The ask bar in the top bar: always there, "/" jumps to it. */
export function AskBar({ copilot, onOpen }: { copilot: Copilot; onOpen: () => void }) {
  const [text, setText] = useState("");
  const waiting = !!copilot.preview;
  const go = async () => { if (!text.trim()) { onOpen(); return; } onOpen(); const t = text; if (await copilot.ask(t) !== false) setText(""); };
  return (
    <div className={"askbar" + (copilot.busy ? " busy" : "")} data-testid="askbar">
      <CopilotMark size={15} busy={copilot.busy} />
      <input id="rj-command" type="text" aria-label="Command" value={text} maxLength={500} disabled={copilot.busy || waiting}
        placeholder={waiting ? "Keep or discard the preview first" : copilot.busy ? "Working on it" : "Tell the copilot what to edit"}
        onChange={(e) => setText(e.target.value)} onFocus={onOpen}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") go(); if (e.key === "Escape") (e.target as HTMLInputElement).blur(); }} />
      {copilot.busy ? <button className="ask-go" title="Stop" aria-label="Stop" onClick={copilot.stop}><Icon name="x" size={13} /></button>
        : text ? <button className="ask-go" title="Do it (Enter)" aria-label="Do it" onClick={go}><Icon name="chevron" size={13} /></button> : <kbd className="kbd">/</kbd>}
    </div>
  );
}

/** Its sign: a splice, two pieces of film meeting. */
export function CopilotMark({ size = 16, busy }: { size?: number; busy?: boolean }) {
  return <svg className={"copilot-mark" + (busy ? " busy" : "")} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"><path className="l" d="M1 3h7l-3 10H1z" /><path className="r" d="M10 3h5v10H7z" /></svg>;
}

/** What happened to the video, drawn to scale: the edit you had, with the parts taken out. */
function EditMap({ result }: { result: PlanResult }) {
  const cuts = result.outcomes.flatMap((o) => o.marks).filter((m) => m.was), adds = result.outcomes.flatMap((o) => o.marks).filter((m) => m.tone === "add" && m.end === undefined);
  if (!cuts.length && !adds.length) return null;
  const B = Math.max(result.before, 0.01), A = Math.max(result.after, 0.01);
  return (
    <div className="edit-map" data-testid="edit-map">
      {cuts.length > 0 && <><span className="mono">{fmtTime(result.before, false)}</span>
        <div className="em-bar" title="Before: the shaded parts are taken out">{cuts.map((m, i) => <i key={i} style={{ left: `${(m.was![0] / B) * 100}%`, width: `${Math.max(0.4, ((m.was![1] - m.was![0]) / B) * 100)}%` }} />)}</div></>}
      <span className="mono">{fmtTime(result.after, false)}</span>
      <div className="em-bar after" style={{ width: `${Math.min(100, (A / B) * 100)}%` }} title="After">{adds.slice(0, 200).map((m, i) => <b key={i} style={{ left: `${(m.t / A) * 100}%` }} />)}</div>
    </div>
  );
}

function StepRow({ run, i, copilot, onSeek }: { run: Run; i: number; copilot: Copilot; onSeek: (m: Mark) => void }) {
  const [open, setOpen] = useState(false);
  const step = run.steps[i], live = run.live[i], off = run.skip.includes(i);
  const out = isOutcome(live) ? live : null;
  const working = run.state === "working" && !out && !!live;
  const pct = working && live && !isOutcome(live) && live.progress !== null ? Math.round(live.progress * 100) : null;
  const st = off ? "off" : out ? out.status : working ? "working" : run.state === "working" ? "waiting" : "stopped";
  const marks = out?.marks ?? [];
  const canToggle = run.state === "ready" && run.steps.length > 1 && (off || out?.status === "done");
  return (
    <li className={"cp-step " + st} data-testid="cp-step" data-op={step.op} data-status={st}>
      <span className="cp-ico"><Icon name={st === "done" ? "check" : st === "failed" || st === "blocked" ? "warn" : STEP_ICON[step.op]} size={14} /></span>
      <div className="cp-body">
        <div className="cp-title"><b>{STEP_NAME[step.op]}</b>{pct !== null && <span className="mono">{pct}%</span>}</div>
        {working && live && !isOutcome(live) && <><div className="cp-text">{live.text}</div><div className={"cp-bar" + (pct === null ? " wait" : "")}><i style={{ width: pct === null ? undefined : `${pct}%` }} /></div></>}
        {(out || off) && <div className="cp-text">{off ? "Left out" : out!.summary}</div>}
        {out?.caution && !off && <div className="cp-caution"><Icon name="warn" size={12} />{out.caution}</div>}
        {out && !off && (out.why || marks.length > 0) && <button className="cp-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Less" : marks.length ? "Why, and where" : "Why"}</button>}
        {open && out && !off && <div className="cp-detail">{out.why && <p>{out.why}</p>}
          {marks.length > 0 && <div className="cp-where">{marks.slice(0, 40).map((m, k) => <button key={k} title={m.label} className={m.tone} onClick={() => onSeek(m)}>{fmtTime(m.t, false)}</button>)}{marks.length > 40 && <span>and {marks.length - 40} more</span>}</div>}</div>}
      </div>
      {canToggle && <label className="switch" title={off ? "Put this back" : "Leave this out"}><input type="checkbox" checked={!off} disabled={copilot.busy} aria-label={`Include: ${STEP_NAME[step.op]}`} onChange={() => copilot.toggleStep(run, i)} /><span /></label>}
    </li>
  );
}

/** The copilot's dock (Phase 24): what it noticed, what you asked, and each edit as a set of steps you
 *  can look at, switch off, keep, discard and undo. */
export default function CopilotPanel({ copilot, tabs, doc, seek, keep, undoRun, canUndo, byMedia, onClose }: {
  copilot: Copilot; tabs: React.ReactNode; doc: EditDoc; seek: (t: number) => void; keep: () => void;
  undoRun: (r: Run) => void; canUndo: (r: Run) => boolean; byMedia: Record<string, unknown[]> | null; onClose: () => void;
}) {
  const [talk, setTalk] = useState<Record<string, [number, number][]> | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const ids = useMemo(() => [...new Set(doc.timeline.tracks.filter((t) => t.kind === "audio" && t.role !== "music" && !t.muted).flatMap((t) => t.clips.map((c) => c.media_id)))].slice(0, 12), [doc.timeline]);
  const key = ids.join();
  useEffect(() => {
    let on = true;
    (async () => { const out: Record<string, [number, number][]> = {}; for (const m of ids) { try { out[m] = await copilot.talk(m); } catch { /* that file's sound can't be read */ } } if (on) setTalk(out); })();
    return () => { on = false; };
  }, [key]);
  const found: Notice[] = useMemo(() => (talk ? notices(doc, talk, Object.values(byMedia ?? {}).some((w) => w.length)) : []), [talk, doc, byMedia]);
  const last = copilot.runs[copilot.runs.length - 1];
  useEffect(() => { const el = body.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); }, [copilot.runs.length, last?.state]);
  const idle = !copilot.busy && !copilot.preview;

  return (
    <div className="pane copilot" data-testid="copilot">
      <div className="pane-head">{tabs}<span className="spacer" />
        {copilot.runs.length > 0 && idle && <button className="btn icon ghost xs" title="Clear this list (your edits stay)" aria-label="Clear the list" onClick={copilot.clear}><Icon name="trash" size={13} /></button>}
        <button className="btn icon ghost xs" title="Hide this panel (more room for the preview)" aria-label="Hide the media panel" onClick={onClose} style={{ transform: "scaleX(-1)" }}><Icon name="chevron" size={14} /></button></div>
      <div className="pane-body" ref={body}>
        {copilot.runs.length === 0 && (
          <div className="cp-hello"><p>Say what you want in your own words. You'll see every change on the timeline before it's kept.</p></div>
        )}
        {copilot.runs.map((r) => (
          <section key={r.id} className={"cp-run " + r.state} data-testid="cp-run" data-state={r.state}>
            <h4><span>{r.request}</span></h4>
            {r.note === "?" ? <p className="cp-note">I can't do that one yet. Try one of the ideas below, or say it another way.</p> : r.note && <p className="cp-note">{r.note}</p>}
            {r.viaAi && <p className="cp-note dim">Worded by your local AI, done by RJClip.</p>}
            {r.steps.length > 0 && <ol className="cp-steps">{r.steps.map((_, i) => <StepRow key={i} run={r} i={i} copilot={copilot} onSeek={(m) => seek(copilot.preview?.view === "before" && copilot.preview.runId === r.id && m.was ? m.was[0] : m.t)} />)}</ol>}
            {(r.state === "ready" || r.state === "kept") && r.result && <EditMap result={r.result} />}
            {r.state === "ready" && copilot.preview?.runId === r.id && (
              <div className="cp-decide">
                <div className="seg" role="group" aria-label="Show the edit">
                  {(["before", "after"] as const).map((v) => <button key={v} aria-pressed={copilot.preview!.view === v} onClick={() => copilot.setView(v)}>{v === "before" ? "Before" : "After"}</button>)}</div>
                <span className="spacer" />
                <button className="btn sm ghost" data-testid="cp-discard" disabled={copilot.busy} onClick={copilot.discard}>Discard</button>
                <button className="btn sm keep" data-testid="cp-keep" disabled={copilot.busy} onClick={keep}><Icon name="check" size={13} />Keep</button>
              </div>
            )}
            {r.state === "working" && <button className="btn sm ghost" onClick={copilot.stop}>Stop</button>}
            {r.state === "kept" && <div className="cp-after">{r.undone ? "Undone" : <>Kept{r.result && Math.abs(r.result.before - r.result.after) > 0.05 ? `, ${fmtLen(Math.abs(r.result.before - r.result.after))} ${r.result.after < r.result.before ? "shorter" : "longer"}` : ""}
              {canUndo(r) && <button className="cp-more" onClick={() => undoRun(r)}>Undo</button>}</>}</div>}
            {r.state === "discarded" && <div className="cp-after">Discarded. Nothing changed.</div>}
            {r.state === "stopped" && <div className="cp-after">Stopped. Nothing changed.</div>}
          </section>
        ))}
        {idle && (
          <>
            {found.length > 0 && <div className="cp-ideas" data-testid="cp-notices"><h5>In this edit</h5>
              {found.map((n) => <button key={n.id} className="cp-notice" onClick={() => copilot.ask(n.ask)}><span>{n.text}</span><em>{n.ask}</em></button>)}</div>}
            {(copilot.runs.length === 0 || last?.note === "?") && <div className="cp-ideas"><h5>Things you can ask</h5>
              {SUGGESTIONS.filter((s) => !found.some((n) => n.ask === s)).map((s) => <button key={s} className="cp-idea" onClick={() => copilot.ask(s)}>{s}</button>)}
              <p className="dim">Or be exact: “cut 0:10 to 0:20”, “add a whoosh at 0:42”, “music to 30%”, “find where I talk about paint”.</p></div>}
          </>
        )}
      </div>
    </div>
  );
}
