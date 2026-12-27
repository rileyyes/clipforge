// Phase 24: runs the copilot for one open project: understands a request, runs its plan on a copy of
// the edit with live progress, and holds the result as a preview until you keep or discard it.
import { useCallback, useRef, useState } from "react";
import { call } from "./api";
import { planFor, runPlan, type EditDoc, type Mark, type Outcome, type PlanResult, type Report, type Services, type Step } from "./timeline/copilot";
import type { Word } from "./timeline/cleanup";
import { timelineDuration } from "./timeline/ops";
import type { MediaAsset } from "./timeline/types";

export type Live = { progress: number | null; text: string } | Outcome;
export interface Run {
  id: number; request: string; steps: Step[]; skip: number[]; live: (Live | null)[];
  /** working → ready (a preview waits) → kept / discarded; "said": an answer without an edit */
  state: "working" | "ready" | "kept" | "discarded" | "said" | "stopped";
  result?: PlanResult; note?: string; viaAi?: boolean; undone?: boolean;
}
export interface Preview { runId: number; doc: EditDoc; base: EditDoc; marks: Mark[]; view: "after" | "before" }
export const isOutcome = (x: Live | null | undefined): x is Outcome => !!x && "status" in x;

async function follow(jobId: string, report: Report, stopped: () => boolean): Promise<any> {
  for (;;) {
    if (stopped()) { call("POST", `/api/jobs/${jobId}/cancel`).catch(() => {}); throw new Error("cancelled"); }
    const j = await call<any>("GET", `/api/jobs/${jobId}`);
    if (j.status === "succeeded") return j;
    if (!["queued", "running"].includes(j.status)) throw new Error(j.error || "That was stopped before it finished.");
    const part = j.stage_count > 1 && j.stage_index ? (j.stage_index - 1 + (j.progress ?? 0)) / j.stage_count : j.progress;
    report(j.status === "queued" ? null : part ?? null, j.status === "queued" ? "Waiting for another job to finish" : j.stage || "Working");
    await new Promise((r) => setTimeout(r, 350));
  }
}

/** Watch the footage (once per recording; the answer is kept). */
export async function scanFootage(projectId: string, want: string[]) {
  await follow((await call<any>("POST", `/api/projects/${projectId}/copilot/scan`, { want })).id, () => {}, () => false);
}

export function useCopilot({ projectId, getDoc, getCtx, apply, seek, undo, redo, onMedia, onWords, onJobs }: {
  projectId: string; getDoc: () => EditDoc | null; getCtx: () => { playhead: number; selection: string[] };
  apply: (doc: EditDoc, label: string) => void; seek: (t: number) => void; undo: () => void; redo: () => void;
  onMedia: () => Promise<void> | void; onWords: () => Promise<void> | void; onJobs: () => void;
}) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);
  const next = useRef(1);
  const cb = useRef({ getDoc, getCtx, apply, seek, undo, redo, onMedia, onWords, onJobs });
  cb.current = { getDoc, getCtx, apply, seek, undo, redo, onMedia, onWords, onJobs };
  const talk = useRef(new Map<string, Promise<[number, number][]>>());
  const P = `/api/projects/${projectId}`;

  const services = useRef<Services>(null as unknown as Services);
  if (!services.current) {
    const words = async () => (await call<{ media: Record<string, Word[]> }>("GET", `${P}/words`)).media ?? {};
    const scan = async (want: string[], report: Report) => { const j = await call<any>("POST", `${P}/copilot/scan`, { want }); cb.current.onJobs(); await follow(j.id, report, () => stop.current); };
    services.current = {
      talk: (mid) => {
        if (!talk.current.has(mid)) talk.current.set(mid, call<{ talk: [number, number][] }>("GET", `${P}/media/${mid}/talk`).then((r) => r.talk).catch((e) => { talk.current.delete(mid); throw e; }));
        return talk.current.get(mid)!;
      },
      words,
      transcribe: async (report) => {
        const st = await call<any>("GET", `${P}/fx/status`);
        if (!st.transcriber) throw new Error("This needs speech-to-text, which isn't installed yet. It's free and runs on this computer: Effects, Transcript shows how.");
        const j = await call<any>("POST", `${P}/transcribe`, {});
        cb.current.onJobs();
        await follow(j.id, (p, t) => report(p, t === "Working" ? "Writing down what's said" : t), () => stop.current);
        await cb.current.onWords();
        return words();
      },
      highlights: async (timeline, q, report) => {
        await scan(["sound", "laughs"], report);
        report(null, "Choosing the best parts");
        return call("POST", `${P}/highlights`, { target: q.target, kind: q.kind, query: q.query, timeline });
      },
      scenes: async (timeline, report) => {
        await scan(["scenes"], report);
        const r = await call<{ scenes: { t: number }[] }>("POST", `${P}/scenes`, { timeline });
        window.dispatchEvent(new Event("rjclip-scenes"));
        return [...new Set(r.scenes.map((s) => s.t))].sort((a, b) => a - b);
      },
      color: async (media_ids) => (await call<any>("POST", `${P}/color/auto`, { media_ids, mode: "fix", reference_media_id: null })).results,
      music: async (id) => { const r = await call<{ media: MediaAsset }>("POST", `${P}/music/use`, { id }); await cb.current.onMedia(); return r.media; },
      tracks: async () => (await call<any>("GET", "/api/music")).tracks,
    };
  }

  const patch = (id: number, f: (r: Run) => Partial<Run>) => setRuns((rs) => rs.map((r) => (r.id === id ? { ...r, ...f(r) } : r)));

  const execute = useCallback(async (id: number, steps: Step[], skip: number[], base: EditDoc, request: string, instant: boolean) => {
    stop.current = false;
    setBusy(true);
    patch(id, () => ({ steps, skip, state: "working", live: steps.map(() => null) }));
    try {
      const res = await runPlan(steps, base, services.current, { skip: new Set(skip), ctx: cb.current.getCtx(), cancelled: () => stop.current,
        onStep: (i, s) => patch(id, (r) => ({ live: r.live.map((x, k) => (k === i ? s : x)) })) });
      if (instant) {
        if (res.changed) cb.current.apply(res.doc, res.outcomes.length === 1 ? res.outcomes[0].summary.slice(0, 60) : `Copilot: ${request.slice(0, 48)}`);
        if (res.seek !== undefined) cb.current.seek(res.seek);
        patch(id, () => ({ state: res.changed ? "kept" : "said", result: res }));
        setPreview(null);
      } else if (res.changed) {
        patch(id, () => ({ state: "ready", result: res }));
        setPreview((p) => ({ runId: id, doc: res.doc, base, marks: res.outcomes.flatMap((o) => o.marks), view: p?.runId === id ? p.view : "after" }));
        const first = res.outcomes.flatMap((o) => o.marks).sort((a, b) => a.t - b.t)[0];
        cb.current.seek(res.seek ?? Math.max(0, (first?.t ?? 0) - 1));
      } else {
        patch(id, () => ({ state: "said", result: res }));
        setPreview(null);
        if (res.seek !== undefined) cb.current.seek(res.seek);
      }
    } catch (e: any) {
      setPreview(null);
      patch(id, () => (e.message === "cancelled" ? { state: "stopped" } : { state: "said", note: e.message }));
    } finally { setBusy(false); }
  }, []);

  /** One request, typed or picked. Returns false when it has to wait. */
  const ask = useCallback(async (text: string): Promise<boolean> => {
    const request = text.trim();
    const doc = cb.current.getDoc();
    if (!request || busy || preview || !doc) return false;
    const low = request.toLowerCase().replace(/[.!]+$/, "");
    const id = next.current++;
    const start = (r: Partial<Run>) => setRuns((rs) => [...rs, { id, request, steps: [], skip: [], live: [], state: "working", ...r } as Run].slice(-40));
    if (/^(undo|undo that|go back)$/.test(low)) { cb.current.undo(); start({ state: "said", note: "Undone." }); return true; }
    if (/^redo$/.test(low)) { cb.current.redo(); start({ state: "said", note: "Redone." }); return true; }
    const ctx = { playhead: cb.current.getCtx().playhead, end: timelineDuration(doc.timeline) };
    let { steps, unknown } = planFor(request, ctx);
    let viaAi = false;
    start({ steps });
    if (!steps.length) {
      setBusy(true);
      try {
        const r = await call<{ lines: string[] }>("POST", `${P}/command/ai`, { text: request, playhead: ctx.playhead });
        const plans = r.lines.map((l) => planFor(l, ctx));
        steps = plans.flatMap((p) => p.steps); unknown = plans.flatMap((p) => p.unknown); viaAi = steps.length > 0;
      } catch { /* no local AI: say what it can do instead */ } finally { setBusy(false); }
    }
    if (!steps.length) { patch(id, () => ({ state: "said", note: "?" })); return true; }
    patch(id, () => ({ viaAi, note: unknown.length ? `I didn't understand “${unknown.join("”, “")}”, so I left that out.` : undefined }));
    await execute(id, steps, [], doc, request, steps.every((s) => s.op === "command"));
    return true;
  }, [busy, preview, P]);

  const toggleStep = (run: Run, i: number) => {
    if (busy || !preview || preview.runId !== run.id) return;
    const skip = run.skip.includes(i) ? run.skip.filter((x) => x !== i) : [...run.skip, i];
    if (skip.length === run.steps.length) return;
    execute(run.id, run.steps, skip, preview.base, run.request, false);
  };
  const keep = () => {
    if (!preview || busy) return null;
    const run = runs.find((r) => r.id === preview.runId)!;
    const p = preview;
    setPreview(null);
    cb.current.apply(p.doc, `Copilot: ${run.request.slice(0, 48)}`);
    patch(p.runId, () => ({ state: "kept" }));
    return p;
  };
  const discard = () => {
    if (!preview) return;
    patch(preview.runId, () => ({ state: "discarded" }));
    setPreview(null);
  };
  return { runs, preview, busy, ask, stop: () => { stop.current = true; }, keep, discard, toggleStep, talk: services.current.talk,
    setView: (view: Preview["view"]) => setPreview((p) => (p ? { ...p, view } : p)), clear: () => setRuns((r) => r.filter((x) => x.state === "working" || x.state === "ready")),
    markUndone: (id: number) => patch(id, () => ({ undone: true })) };
}
export type Copilot = ReturnType<typeof useCopilot>;
