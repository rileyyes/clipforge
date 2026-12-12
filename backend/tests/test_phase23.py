"""Phase 23: picture overlays — motion presets, Ken Burns and keyframes.

The pixel tests render a white square over black with the real FFmpeg filter graph and measure
where it lands, then compare that with the Python mirror (imageov.pose_at). If the two drift
apart, these tests fail."""
from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from PIL import Image
from pydantic import ValidationError

from app import imageov
from app.schema import OVERLAY_PRESETS, SCHEMA_VERSION, ImageOverlay, Keyframe, Project, Timeline, migrate
from app.storage import new_id

W, H, FPS = 320, 180, 10
START, DUR = 0.5, 3.0
PRESETS_TO_TEST = [p for p in OVERLAY_PRESETS if p != "none"]
HAS_FFMPEG = shutil.which("ffmpeg") is not None


def _ov(**kw) -> ImageOverlay:
    base = {"id": new_id(), "asset": new_id(), "start": START, "duration": DUR,
            "x": 0.5, "y": 0.5, "size": 0.3, "opacity": 1.0, "preset": "none", "strength": 0.5}
    base.update(kw)
    return ImageOverlay(**base)


# ---------------------------------------------------------------- schema
def test_overlay_fields_validate():
    ov = _ov()
    assert ov.preset == "none" and ov.keyframes == {}
    with pytest.raises(ValidationError):
        _ov(preset="spin")
    with pytest.raises(ValidationError):
        _ov(size=0)
    with pytest.raises(ValidationError):
        _ov(opacity=1.5)
    with pytest.raises(ValidationError):
        _ov(asset="not-an-id")


def test_overlay_keyframes_are_checked():
    with pytest.raises(ValidationError):   # only x, y, scale and opacity can be keyframed here
        _ov(keyframes={"rotation": [Keyframe(t=0, v=10)]})
    with pytest.raises(ValidationError):   # x is a fraction of the frame, so 3 is out of range
        _ov(keyframes={"x": [Keyframe(t=0, v=3)]})
    with pytest.raises(ValidationError):   # out of time order
        _ov(keyframes={"y": [Keyframe(t=2, v=0.2), Keyframe(t=1, v=0.8)]})
    ok = _ov(keyframes={"x": [Keyframe(t=0, v=0.2), Keyframe(t=2, v=0.8, ease="ease")]})
    assert len(ok.keyframes["x"]) == 2


def test_timeline_has_overlays_and_old_projects_upgrade():
    assert SCHEMA_VERSION >= 11
    assert Timeline().overlays == []
    d = migrate({"schema_version": 10, "id": new_id(), "name": "x"})
    assert d["schema_version"] == SCHEMA_VERSION
    p = Project.model_validate({"id": new_id(), "name": "x", "schema_version": SCHEMA_VERSION,
                                "timeline": {"overlays": [_ov().model_dump(mode="json")]}})
    assert len(p.timeline.overlays) == 1


# ---------------------------------------------------------------- Python mirror
def test_static_overlay_stays_put():
    ov = _ov(x=0.3, y=0.6, opacity=0.5)
    for u in (0, 0.7, 2.9):
        p = imageov.pose_at(ov, u)
        assert p == pytest.approx({"x": 0.3, "y": 0.6, "scale": 1.0, "opacity": 0.5})


def test_slide_enters_from_the_left_and_settles():
    ov = _ov(preset="slide_left", strength=0.5, x=0.5)
    assert imageov.pose_at(ov, 0)["x"] == pytest.approx(0.0)        # starts off the edge (0.5 - 0.5)
    assert imageov.pose_at(ov, 0.25)["x"] == pytest.approx(0.25)    # half way through the 0.5 s slide
    assert imageov.pose_at(ov, 0.5)["x"] == pytest.approx(0.5)      # settled on its base x
    assert imageov.pose_at(ov, 2.0)["x"] == pytest.approx(0.5)


def test_slide_directions_mirror_each_other():
    for p, axis, sign in (("slide_left", "x", -1), ("slide_right", "x", 1),
                          ("slide_up", "y", 1), ("slide_down", "y", -1)):
        ov = _ov(preset=p, x=0.5, y=0.5)
        off = imageov.pose_at(ov, 0)[axis] - 0.5
        assert off * sign > 0, p


def test_zoom_punches_in_and_holds():
    ov = _ov(preset="zoom", strength=1.0)
    assert imageov.pose_at(ov, 0)["scale"] == pytest.approx(1.0)
    assert imageov.pose_at(ov, 0.5)["scale"] == pytest.approx(1.6)
    assert imageov.pose_at(ov, 2.0)["scale"] == pytest.approx(1.6)


def test_kenburns_drifts_over_the_whole_overlay():
    ov = _ov(preset="kenburns", strength=1.0)
    a, b = imageov.pose_at(ov, 0), imageov.pose_at(ov, DUR)
    assert a["scale"] == pytest.approx(1.0) and b["scale"] == pytest.approx(1.3)
    assert b["x"] < a["x"]                                          # pans left as it zooms
    assert imageov.pose_at(ov, DUR / 2)["scale"] == pytest.approx(1.15)


def test_bounce_lands_back_on_the_base_pose():
    ov = _ov(preset="bounce", strength=1.0, y=0.5)
    assert imageov.pose_at(ov, 0)["y"] == pytest.approx(0.5)
    dips = [imageov.pose_at(ov, u / 20)["y"] for u in range(0, 30)]
    assert min(dips) < 0.5 - 0.01                                   # it rises (smaller y is higher)
    assert imageov.pose_at(ov, 2.0)["y"] == pytest.approx(0.5)      # and it has stopped


def test_shake_is_gone_after_a_second():
    ov = _ov(preset="shake", strength=1.0)
    assert any(abs(imageov.pose_at(ov, u / 30)["x"] - 0.5) > 0.001 for u in range(1, 30))
    assert imageov.pose_at(ov, 1.5)["x"] == pytest.approx(0.5)


def test_keyframes_override_the_base_and_presets_add_on_top():
    ov = _ov(x=0.5, keyframes={"x": [Keyframe(t=0, v=0.2), Keyframe(t=2, v=0.8)]})
    assert imageov.pose_at(ov, 1.0)["x"] == pytest.approx(0.5)
    ov2 = ov.model_copy(update={"preset": "slide_right", "strength": 0.0})   # offset 0.2*(1-p)
    assert imageov.pose_at(ov2, 0)["x"] == pytest.approx(0.2 + 0.2)


# ---------------------------------------------------------------- FFmpeg (real render)
def _white_png(tmp: Path) -> Path:
    p = tmp / "white.png"
    Image.new("RGBA", (100, 100), (255, 255, 255, 255)).save(p)
    return p


def _render_overlay(tmp: Path, ov: ImageOverlay, base: str = "black") -> list[np.ndarray]:
    """Render ov over a 4 s base frame (black, or the given colour) at 10 fps; return every frame (H, W, 3)."""
    pic = _white_png(tmp)
    work = tmp
    last, k = "v0", 1
    g: list[str] = []
    png = work / "ov_x.png"
    from app.effects import image_png
    image_png(pic, max(2, int(W * ov.size)), png)
    dur = ov.duration
    more = ["-loop", "1", "-framerate", str(FPS), "-t", f"{dur:.3f}", "-i", str(png)]
    if ov.backdrop:
        black = work / "ov_black.png"
        imageov._black_frame(black, W, H)
        bd = ov.model_copy(update={"size": 1.0, "x": 0.5, "y": 0.5, "preset": "none",
                                   "keyframes": {k2: v for k2, v in ov.keyframes.items() if k2 == "opacity"}})
        more = ["-loop", "1", "-framerate", str(FPS), "-t", f"{dur:.3f}", "-i", str(black)] + more
        steps, last = imageov.filter_steps(bd, W, H, ov.start, ov.start + dur, 1, last, "tb")
        g.extend(steps)
        k = 2
        more_pic = more[4:]   # the picture input follows the backdrop input
    steps, last = imageov.filter_steps(ov, W, H, ov.start, ov.start + dur, k, last, "t")
    g.extend(steps)
    fc = "[0:v]null[v0];" + ";".join(g) + f";[{last}]format=rgb24[out]"
    cmd = ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"color=c=0x707070:s={W}x{H}:r={FPS}:d=4.2" if base == "grey"
           else f"color=c=black:s={W}x{H}:r={FPS}:d=4.2",
           *more, "-filter_complex", fc, "-map", "[out]", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    n = len(raw) // (W * H * 3)
    return [np.frombuffer(raw[i * W * H * 3:(i + 1) * W * H * 3], np.uint8).reshape(H, W, 3) for i in range(n)]


def _white_bbox(frame: np.ndarray):
    m = (frame > 200).all(axis=2)
    ys, xs = np.nonzero(m)
    if xs.size == 0:
        return None
    return xs.min(), xs.max(), ys.min(), ys.max()


@pytest.mark.skipif(not HAS_FFMPEG, reason="ffmpeg is not installed")
@pytest.mark.parametrize("preset", PRESETS_TO_TEST)
def test_ffmpeg_matches_the_python_mirror(tmp_path, preset):
    ov = _ov(preset=preset, strength=0.8)
    frames = _render_overlay(tmp_path, ov)
    checked = 0
    for u in (0.1, 0.3, 0.6, 0.9, 1.4, 2.2):
        t = START + u
        idx = round(t * FPS)
        if idx >= len(frames):
            continue
        p = imageov.pose_at(ov, u)
        size_px = max(2, int(W * ov.size)) * p["scale"]
        w = max(2, int(size_px))
        cx, cy = W * p["x"], H * p["y"]
        left, top = cx - w / 2, cy - w / 2
        box = _white_bbox(frames[idx])
        if box is None:
            continue
        x0, x1, y0, y1 = box
        if x0 <= 1 or x1 >= W - 2 or y0 <= 1 or y1 >= H - 2:
            continue                     # partly off the frame: the edge is clipped, so skip it
        checked += 1
        assert abs(x0 - left) <= 2.5, (preset, u, x0, left)
        assert abs(y0 - top) <= 2.5, (preset, u, y0, top)
        assert abs((x1 - x0 + 1) - w) <= 3, (preset, u, x1 - x0 + 1, w)
    assert checked >= 2, f"{preset}: too few fully visible samples to compare"


@pytest.mark.skipif(not HAS_FFMPEG, reason="ffmpeg is not installed")
def test_nothing_shows_before_the_overlay_starts(tmp_path):
    frames = _render_overlay(tmp_path, _ov())
    assert _white_bbox(frames[round(0.2 * FPS)]) is None
    assert _white_bbox(frames[round(1.0 * FPS)]) is not None


@pytest.mark.skipif(not HAS_FFMPEG, reason="ffmpeg is not installed")
def test_keyframed_opacity_fades_in(tmp_path):
    ov = _ov(keyframes={"opacity": [Keyframe(t=0, v=0.0), Keyframe(t=2, v=1.0)]})
    frames = _render_overlay(tmp_path, ov)
    def centre(u):
        return int(frames[round((START + u) * FPS)][H // 2, W // 2].mean())
    assert centre(0.05) < 40
    assert 90 < centre(1.0) < 170
    assert centre(2.2) > 235


@pytest.mark.skipif(not HAS_FFMPEG, reason="ffmpeg is not installed")
def test_keyframed_position_moves_the_picture(tmp_path):
    ov = _ov(keyframes={"x": [Keyframe(t=0, v=0.2), Keyframe(t=2, v=0.8)]})
    frames = _render_overlay(tmp_path, ov)
    for u, want in ((0.0, 0.2), (1.0, 0.5), (2.0, 0.8)):
        box = _white_bbox(frames[round((START + u) * FPS)])
        centre = (box[0] + box[1]) / 2
        assert abs(centre - W * want) <= 3, (u, centre)


# ---------------------------------------------------------------- shared vectors (Python and the editor)
def test_pose_vectors_match_the_recorded_values():
    """backend/tests/data/imageov_vectors.json is also read by the editor's unit tests."""
    import json
    from pathlib import Path
    data = json.loads((Path(__file__).parent / "data" / "imageov_vectors.json").read_text())
    for case in data["cases"]:
        ov = ImageOverlay.model_validate({**case["overlay"], "id": new_id(), "asset": new_id()})
        for pt in case["points"]:
            got = imageov.pose_at(ov, pt["u"])
            for k in ("x", "y", "scale", "opacity"):
                assert got[k] == pytest.approx(pt[k], abs=1e-6), (case["overlay"]["preset"], pt["u"], k)


# ---------------------------------------------------------------- a whole export
@pytest.mark.skipif(not HAS_FFMPEG, reason="ffmpeg is not installed")
def test_export_draws_the_moving_picture(tmp_path):
    """The full render path (render_project → _video_effects → add_overlays): a white picture that
    zooms in from 1 s is in the export at its place, and it's bigger later on."""
    from app.schema import Project
    from .test_audio_transitions import _project, _render
    from .test_phase15 import frame_at

    s, p, pdir, _ = _project(tmp_path, [("red", 0, {"start": 0, "source_in": 0, "source_out": 6})])
    fxd = pdir / "fx"
    fxd.mkdir(exist_ok=True)
    aid = new_id()
    Image.new("RGBA", (200, 120), (255, 255, 255, 255)).save(fxd / f"{aid}.png")
    d = p.model_dump(mode="json")
    d["timeline"]["overlays"] = [ImageOverlay(id=new_id(), asset=aid, start=1, duration=3, x=0.5, y=0.5,
                                              size=0.3, preset="zoom", strength=0.5).model_dump(mode="json")]
    out, _ = _render(s, Project.model_validate(d), pdir, "pictures")

    def white_width(t):
        f = frame_at(out, t, w=160, h=90)
        m = (f > 200).all(axis=2)
        xs = np.nonzero(m.any(axis=0))[0]
        return 0 if xs.size == 0 else int(xs.max() - xs.min() + 1)

    assert white_width(0.5) == 0                     # not there before its start
    early, late = white_width(1.2), white_width(3.5)
    assert early > 0 and late > early + 4, (early, late)   # it's there, and it zooms in


@pytest.mark.skipif(not HAS_FFMPEG, reason="ffmpeg is not installed")
def test_backdrop_blacks_out_the_frame_behind_the_picture(tmp_path):
    """An intro card: a grey video (112) behind it turns black while the card is up, and the grey
    comes back when the card fades out."""
    ov = _ov(backdrop=True, keyframes={"opacity": [Keyframe(t=0, v=0.0), Keyframe(t=0.5, v=1.0),
                                                   Keyframe(t=2.5, v=1.0), Keyframe(t=3.0, v=0.0)]})
    frames = _render_overlay(tmp_path, ov, base="grey")

    def corner(u):   # top-left corner, well away from the picture
        return float(frames[round((START + u) * FPS)][4, 4].mean())

    assert abs(corner(0.0) - 112) < 4            # before the card fades in: the grey video
    assert abs(corner(0.1) - 0.8 * 112) < 6      # 20% through the fade-in: 20% black over grey
    assert corner(1.0) < 4                       # card is up: black behind the picture
    assert abs(corner(2.9) - 0.8 * 112) < 6      # fading out: the card is 20% opaque, so 80% grey shows
    assert abs(corner(3.5) - 112) < 4            # card gone: the grey video shows through
