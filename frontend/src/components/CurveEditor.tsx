import React, { useRef } from "react";
import { clampCurve, easeAt, feelOf, FEELS, type Curve } from "../timeline/curves";
import type { Keyframe } from "../timeline/types";

const S = 132, PAD = 26, BOX = S - 2 * PAD;       // the 0..1 square, with room for overshoot
const px = (x: number) => PAD + x * BOX;
const py = (y: number) => S - PAD - y * BOX;

function path(k: Keyframe, w: number, h: number, pad: number): string {
  let d = "";
  for (let i = 0; i <= 32; i++) {
    const p = i / 32, y = i === 32 ? 1 : easeAt(k, p);
    d += `${i ? "L" : "M"}${(pad + p * (w - 2 * pad)).toFixed(1)} ${(h - pad - y * (h - 2 * pad)).toFixed(1)}`;
  }
  return d;
}

/** How something moves from one keyframe to the next: pick a feel, or drag the two handles to
 *  draw your own curve (Phase 24). Left to right is time, bottom to top is how far it has got. */
export default function CurveEditor({ value, onChange }: {
  value: Keyframe; onChange: (ease: NonNullable<Keyframe["ease"]>, curve: Curve | null, live: boolean) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const feel = feelOf(value);
  const curve: Curve = value.ease === "curve" && value.curve ? value.curve : value.ease === "ease" ? [0.42, 0, 0.58, 1] : [0.25, 0.25, 0.75, 0.75];
  const drag = (which: 0 | 1) => (e: React.PointerEvent) => {
    e.preventDefault();
    const r = svg.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const x = ((ev.clientX - r.left) / r.width) * S, y = ((ev.clientY - r.top) / r.height) * S;
      const c = [...curve];
      c[which * 2] = (x - PAD) / BOX; c[which * 2 + 1] = (S - PAD - y) / BOX;
      onChange("curve", clampCurve(c), true);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", () => window.removeEventListener("pointermove", move), { once: true });
  };
  const nudge = (which: 0 | 1) => (e: React.KeyboardEvent) => {
    const d = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, 0.05], ArrowDown: [0, -0.05] }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const c = [...curve]; c[which * 2] += d[0]; c[which * 2 + 1] += d[1];
    onChange("curve", clampCurve(c), true);
  };
  const editable = value.ease !== "hold";
  return (
    <div className="curve-editor" data-testid="curve-editor">
      <div className="curve-feels" role="radiogroup" aria-label="How it moves">
        {FEELS.map((f) => (
          <button key={f.id} role="radio" aria-checked={feel === f.id} className={"curve-feel" + (feel === f.id ? " on" : "")} title={f.hint}
            onClick={() => onChange(f.ease!, f.curve ?? null, false)}>
            <svg viewBox="0 0 34 26" width="34" height="26" aria-hidden="true"><path d={path({ t: 0, v: 0, ease: f.ease, curve: f.curve }, 34, 26, 6)} /></svg>
            <span>{f.name}</span>
          </button>
        ))}
      </div>
      {editable && (
        <svg ref={svg} className="curve-graph" viewBox={`0 0 ${S} ${S}`} role="group" aria-label="Your own curve: drag the two handles">
          <rect x={PAD} y={PAD} width={BOX} height={BOX} className="frame" />
          <line x1={px(0)} y1={py(0)} x2={px(curve[0])} y2={py(curve[1])} className="arm" />
          <line x1={px(1)} y1={py(1)} x2={px(curve[2])} y2={py(curve[3])} className="arm" />
          <path d={path(value.ease === "curve" || value.ease === "ease" ? value : { ...value, ease: "linear" }, S, S, PAD)} className="line" />
          {([0, 1] as const).map((w) => (
            <circle key={w} cx={px(curve[w * 2])} cy={py(curve[w * 2 + 1])} r={6} className="grip" tabIndex={0} role="slider"
              aria-label={w ? "Arrival handle" : "Departure handle"} aria-valuetext={`${curve[w * 2]}, ${curve[w * 2 + 1]}`} aria-valuenow={curve[w * 2]}
              data-testid={`curve-handle-${w}`} onPointerDown={drag(w)} onKeyDown={nudge(w)} />
          ))}
        </svg>
      )}
    </div>
  );
}
