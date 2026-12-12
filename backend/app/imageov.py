"""Phase 23: picture overlays that move — motion presets, Ken Burns and keyframes.

A picture overlay has a base pose (its centre x/y, width ``size`` and ``opacity``). Each frame,
the pose is:

* the keyframed value of x, y, scale (a multiplier of ``size``) and opacity, when keyframed,
  else the base value (keyframes are read with the same rules as clip keyframes, see look.py);
* plus the motion preset's offset for x/y, multiplied into scale, for the time since the
  overlay started (``u``, seconds).

``pose_at`` is the Python version of those rules (used by the tests and to document them);
``filter_graph`` builds the FFmpeg expressions from the same formulas. Keep the two in step.
The editor's preview mirrors them in frontend/src/timeline/imageov.ts.

Presets (``strength`` s in 0..1):
* shake    — a jitter of up to 4% of the frame for 1 s, fading out
* zoom     — punches in to 1 + 0.6·s over 0.5 s, then holds
* slide_*  — enters from off the frame's edge over 0.5 s (distance 0.2 + 0.6·s)
* bounce   — drops and bounces upward (up to 15%·s of the frame height) for about 1.4 s
* kenburns — slow zoom to 1 + 0.3·s and a slow pan over the whole overlay
"""
from __future__ import annotations

import math
from pathlib import Path
from typing import Optional, Sequence

from .look import kf_expr, value_at
from .schema import ImageOverlay, Keyframe

PI = math.pi


def _kfs(ov: ImageOverlay, prop: str) -> list[Keyframe]:
    return ov.keyframes.get(prop) or []


def _slide_dist(s: float) -> float:
    return 0.2 + 0.6 * s


# ---------------------------------------------------------------- Python mirror (tests, docs)

def preset_py(ov: ImageOverlay, u: float) -> tuple[float, float, float]:
    """(dx, dy, scale multiplier) the preset adds at local time ``u``. dx/dy are frame fractions."""
    s, D, p = ov.strength, ov.duration, ov.preset
    if p == "shake":
        env = max(0.0, 1 - u / 1.0)
        return 0.04 * s * env * math.sin(u * 47), 0.04 * s * env * math.cos(u * 53), 1.0
    if p == "zoom":
        return 0.0, 0.0, 1 + 0.6 * s * min(1.0, u / 0.5)
    if p in ("slide_left", "slide_right", "slide_up", "slide_down"):
        q = 1 - min(1.0, u / 0.5)
        d = _slide_dist(s) * q
        return {"slide_left": (-d, 0.0), "slide_right": (d, 0.0),
                "slide_up": (0.0, d), "slide_down": (0.0, -d)}[p] + (1.0,)
    if p == "bounce":
        env = max(0.0, 1 - u / 1.4)
        return 0.0, -0.15 * s * abs(math.sin(u * PI * 2.2)) * env, 1.0
    if p == "kenburns":
        f = min(1.0, u / D) if D > 0 else 1.0
        return -0.06 * s * f, 0.0, 1 + 0.3 * s * f
    return 0.0, 0.0, 1.0


def pose_at(ov: ImageOverlay, u: float) -> dict[str, float]:
    """x, y (frame fractions), scale (multiplier of ``size``) and opacity at local time ``u``."""
    dx, dy, mult = preset_py(ov, u)
    return {
        "x": value_at(_kfs(ov, "x"), u, ov.x) + dx,
        "y": value_at(_kfs(ov, "y"), u, ov.y) + dy,
        "scale": value_at(_kfs(ov, "scale"), u, 1.0) * mult,
        "opacity": value_at(_kfs(ov, "opacity"), u, ov.opacity),
    }


# ---------------------------------------------------------------- FFmpeg

def _num(x: float) -> str:
    return format(x, ".6f").rstrip("0").rstrip(".") if x != int(x) else str(int(x))


def _preset_expr(ov: ImageOverlay, u: str) -> tuple[str, str, str]:
    """FFmpeg expressions (dx, dy, multiplier) for the preset, ``u`` = local time expression."""
    s, D, p = _num(ov.strength), _num(ov.duration), ov.preset
    if p == "shake":
        env = f"max(0,1-{u})"
        return (f"0.04*{s}*{env}*sin({u}*47)", f"0.04*{s}*{env}*cos({u}*53)", "1")
    if p == "zoom":
        return ("0", "0", f"(1+0.6*{s}*min(1,{u}/0.5))")
    if p in ("slide_left", "slide_right", "slide_up", "slide_down"):
        d = f"(0.2+0.6*{s})*(1-min(1,{u}/0.5))"
        return {"slide_left": (f"-{d}", "0"), "slide_right": (d, "0"),
                "slide_up": ("0", d), "slide_down": ("0", f"-{d}")}[p] + ("1",)
    if p == "bounce":
        return ("0", f"-0.15*{s}*abs(sin({u}*{_num(2.2 * PI)}))*max(0,1-{u}/1.4)", "1")
    if p == "kenburns":
        f = f"min(1,{u}/{D})"
        return (f"-0.06*{s}*{f}", "0", f"(1+0.3*{s}*{f})")
    return ("0", "0", "1")


def needs_geq(ov: ImageOverlay) -> bool:
    return bool(_kfs(ov, "opacity"))


def filter_steps(ov: ImageOverlay, W: int, H: int, a: float, b: float, k: int, last: str,
                 tag: str) -> tuple[list[str], str]:
    """The filter chain that places overlay ``ov`` (FFmpeg input ``k``) over stream ``last``.

    Returns (filters, new_last). The input must already be the picture (-loop 1, -t duration).
    The picture's pts is moved to the overlay's start, so ``t`` is timeline seconds."""
    tv = f"(t-{a:.4f})"                 # local time on the timeline (overlay filter)
    gv = f"(T-{a:.4f})"                 # local time on the timeline (geq, after the pts shift)
    kx = kf_expr(_kfs(ov, "x"), tv, ov.x)
    ky = kf_expr(_kfs(ov, "y"), tv, ov.y)
    # the scale filter runs BEFORE the pts shift, so its t is already the overlay's own time
    ks = kf_expr(_kfs(ov, "scale"), "t", 1.0)
    _, _, mult = _preset_expr(ov, "t")
    dx, dy, _ = _preset_expr(ov, tv)
    out: list[str] = []
    out.append(f"[{k}:v]format=rgba,"
               f"scale=w='max(2,trunc(iw*({ks})*({mult})))':h=-2:eval=frame,"
               f"setpts=PTS-STARTPTS+{a:.4f}/TB[ovp{tag}]")
    last_pic = f"ovp{tag}"
    if needs_geq(ov):
        ko = kf_expr(_kfs(ov, "opacity"), gv, ov.opacity)
        out.append(f"[{last_pic}]geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*({ko})'[ovq{tag}]")
        last_pic = f"ovq{tag}"
    elif ov.opacity < 1:
        out.append(f"[{last_pic}]colorchannelmixer=aa={ov.opacity:.4f}[ovq{tag}]")
        last_pic = f"ovq{tag}"
    x = f"main_w*(({kx})+({dx}))-overlay_w/2"
    y = f"main_h*(({ky})+({dy}))-overlay_h/2"
    out.append(f"[{last}][{last_pic}]overlay=x='{x}':y='{y}':enable='between(t,{a:.4f},{b:.4f})':"
               f"eof_action=pass:format=auto[ovo{tag}]")
    return out, f"ovo{tag}"


def visible(ov: ImageOverlay, D: float, win: Optional[tuple[float, float]]) -> bool:
    a, b = ov.start, min(ov.start + ov.duration, D)
    if a >= D or b <= a:
        return False
    if win is None:
        return True
    lo, hi = win
    return b > lo - 0.1 and a < hi + 0.1


def add_overlays(overlays: Sequence[ImageOverlay], project_dir: Path, work: Path, W: int, H: int,
                 F: int, D: float, last: str, g: list[str], more: list[str], k: int,
                 win: Optional[tuple[float, float]] = None, tag: str = "") -> tuple[str, list[str], int]:
    """Append every visible picture overlay to the filter graph. Returns (last, more, next input index).

    A picture that is missing from the project is skipped rather than failing the export."""
    from .effects import image_png
    for i, ov in enumerate(overlays):
        if not visible(ov, D, win):
            continue
        src = project_dir / "fx" / f"{ov.asset}.png"
        if not src.is_file():
            continue
        png = work / f"ov{tag}_{i:04d}.png"
        try:
            image_png(src, max(2, int(W * ov.size)), png)
        except Exception:  # noqa: BLE001 - a broken picture must not kill the export
            continue
        dur = max(0.1, min(ov.start + ov.duration, D) - ov.start)
        if ov.backdrop:
            # a full black frame under the picture: it takes only the picture's opacity (not its
            # motion), so a fade-out of the picture also fades the black away
            black = work / f"ovb{tag}_{i:04d}.png"
            _black_frame(black, W, H)
            bd = ov.model_copy(update={"size": 1.0, "x": 0.5, "y": 0.5, "preset": "none",
                                       "keyframes": {k2: v for k2, v in ov.keyframes.items() if k2 == "opacity"}})
            more += ["-loop", "1", "-framerate", str(F), "-t", f"{dur:.3f}", "-i", str(black)]
            steps, last = filter_steps(bd, W, H, ov.start, ov.start + dur, k, last, f"{tag}{i}b")
            g.extend(steps)
            k += 1
        more += ["-loop", "1", "-framerate", str(F), "-t", f"{dur:.3f}", "-i", str(png)]
        steps, last = filter_steps(ov, W, H, ov.start, ov.start + dur, k, last, f"{tag}{i}")
        g.extend(steps)
        k += 1
    return last, more, k


def _black_frame(path: Path, W: int, H: int) -> None:
    """An opaque black W×H PNG (written once per export piece)."""
    if path.exists():
        return
    from PIL import Image
    Image.new("RGBA", (W, H), (0, 0, 0, 255)).save(path)
