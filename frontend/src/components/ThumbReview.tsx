import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Design, Result } from "../thumbs/model";
import { drawDesign, type ImageMap } from "../thumbs/render";
import { scoreDesign, type Look, type Score } from "../thumbs/score";
import { Icon } from "./ui";

/** Draws the design off screen and scores it (faces and colour are read on this computer). */
export async function review(pid: string, design: Design, images: ImageMap): Promise<Score> {
  const c = document.createElement("canvas");
  c.width = 640; c.height = 360;
  drawDesign(c.getContext("2d")!, design, images, 0.5);
  const s = document.createElement("canvas");
  s.width = 160; s.height = 90;
  const sx = s.getContext("2d")!;
  sx.drawImage(c, 0, 0, 160, 90);
  const px = { w: 160, h: 90, data: sx.getImageData(0, 0, 160, 90).data };
  let look: Look | null = null;
  try {
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
    const r = blob && await fetch(`/api/projects/${pid}/thumbnails/look`, { method: "POST", headers: { "X-RJClip": "1" }, body: blob });
    if (r && r.ok) look = await r.json();
  } catch { /* scored without faces and colour */ }
  return scoreDesign(design, px, look);
}

export function ScoreDial({ value, size = 44 }: { value: number; size?: number }) {
  const r = size / 2 - 4, len = 2 * Math.PI * r;
  const tone = value >= 85 ? "var(--ok)" : value >= 60 ? "var(--warn)" : "var(--err)";
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Score ${value} out of 100`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line-2)" strokeWidth={3} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={tone} strokeWidth={3} strokeDasharray={`${(len * value) / 100} ${len}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x="50%" y="50%" dy="0.35em" textAnchor="middle" fontSize={size * 0.32} fontWeight={650} fill="var(--text)">{value}</text>
    </svg>
  );
}

export function ScoreCard({ pid, design, images, version, onFix }: { pid: string; design: Design; images: ImageMap; version: number; onFix: (r: Result, label: string) => void }) {
  const [score, setScore] = useState<Score | null>(null);
  const run = useRef(0);
  useEffect(() => {
    const id = ++run.current;
    const t = setTimeout(() => review(pid, design, images).then((s) => { if (run.current === id) setScore(s); }).catch(() => {}), 450);
    return () => clearTimeout(t);
  }, [design, version, pid]);
  if (!score) return <div className="card" data-testid="thumb-score"><h3>Thumbnail check</h3><span className="muted" style={{ fontSize: 12 }}>Looking at it…</span></div>;
  const worst = [...score.checks].sort((a, b) => a.points / a.max - b.points / b.max);
  return (
    <div className="card grid" style={{ gap: 10 }} data-testid="thumb-score" data-score={score.total}>
      <div className="row" style={{ gap: 12 }}><ScoreDial value={score.total} /><div><h3 style={{ margin: 0 }}>Thumbnail check</h3><div style={{ fontWeight: 600 }}>{score.verdict}</div></div></div>
      <div className="score-list">
        {worst.map((c) => {
          const f = c.points / c.max;
          return (
            <div key={c.id} className="score-row" data-check={c.id}>
              <span style={{ color: f >= 0.9 ? "var(--ok)" : f >= 0.5 ? "var(--warn)" : "var(--err)" }}><Icon name={f >= 0.9 ? "check" : "warn"} size={13} /></span>
              <div><b>{c.name}</b>{f < 0.9 && <div className="muted">{c.say}</div>}</div>
              {c.fix && f < 0.9 && <button className="btn sm" onClick={() => onFix(c.fix!.run(design), c.fix!.label)}>{c.fix.label}</button>}
            </div>
          );
        })}
      </div>
      <div className="dim" style={{ fontSize: 11 }}>Measures how easy it is to see and read. Whether the idea makes people curious is your call.</div>
    </div>
  );
}

function Shot({ design, images, scale, version }: { design: Design; images: ImageMap; scale: number; version: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { drawDesign(ref.current!.getContext("2d")!, design, images, scale); }, [design, images, scale, version]);
  return <canvas ref={ref} width={1280 * scale} height={720 * scale} style={{ width: "100%", maxWidth: 1280 * scale, display: "block", background: "#000" }} />;
}

export interface Take { id: string; label: string; design: Design }

/** Two versions side by side: big, small, and scored (Phase 24). */
export function CompareTakes({ pid, takes, images, version, onUse, onClose }: {
  pid: string; takes: Take[]; images: ImageMap; version: number; onUse: (t: Take) => void; onClose: () => void;
}) {
  const [a, setA] = useState(takes[0].id), [b, setB] = useState((takes[takes.length - 1] ?? takes[0]).id);
  const [scores, setScores] = useState<Record<string, Score>>({});
  const pair = useMemo(() => [a, b].map((id) => takes.find((t) => t.id === id) ?? takes[0]), [a, b, takes]);
  useEffect(() => {
    let on = true;
    pair.forEach((t) => review(pid, t.design, images).then((s) => on && setScores((m) => ({ ...m, [t.id]: s }))).catch(() => {}));
    return () => { on = false; };
  }, [pair, version]);
  const [sa, sb] = pair.map((t) => scores[t.id]);
  const diffs = sa && sb && a !== b ? sa.checks.map((c, i) => ({ name: c.name, d: sb.checks[i].points - c.points })).filter((x) => x.d) : [];
  return (
    <div className="modal-bg" onClick={onClose} data-testid="compare-takes">
      <div className="modal" style={{ width: 980 }} onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0 }}>Compare versions</h2><span className="spacer" /><button className="btn icon ghost" aria-label="Close" onClick={onClose}><Icon name="x" /></button></div>
        <div className="takes">
          {pair.map((t, i) => (
            <div key={i} className="grid" style={{ gap: 8, alignContent: "start" }} data-testid={`take-${i}`}>
              <div className="row"><select aria-label={i ? "Right version" : "Left version"} value={t.id} onChange={(e) => (i ? setB : setA)(e.target.value)} style={{ flex: 1, minWidth: 0 }}>
                {takes.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>{scores[t.id] && <ScoreDial value={scores[t.id].total} size={38} />}</div>
              <Shot design={t.design} images={images} scale={0.36} version={version} />
              <div className="row" style={{ alignItems: "flex-end" }}><div style={{ width: 168 }}><Shot design={t.design} images={images} scale={0.13125} version={version} /></div>
                <span className="dim" style={{ fontSize: 11 }}>Beside other videos</span><span className="spacer" />
                {t.id !== "draft" && <button className="btn" onClick={() => onUse(t)}>Use this one</button>}</div>
            </div>
          ))}
        </div>
        {a === b ? <div className="muted">Pick two different versions to compare.</div>
          : diffs.length > 0 ? <div className="muted" data-testid="take-diff">Right compared with left: {diffs.map((x) => `${x.name.toLowerCase()} ${x.d > 0 ? "better" : "worse"} (${x.d > 0 ? "+" : ""}${x.d})`).join(" · ")}</div>
          : sa && sb ? <div className="muted" data-testid="take-diff">Both score the same. Go with the one that makes you curious.</div> : <div className="muted">Scoring…</div>}
      </div>
    </div>
  );
}
