"""Phase 24: pictures that turn, drawn motion curves, animated GIFs and a sound with the picture.
Pixel and sound checks on real exports."""
from __future__ import annotations

import io
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from PIL import Image
from pydantic import ValidationError

from app import ffmpeg as ff, fximages, imageov, look
from app.schema import SCHEMA_VERSION, ImageOverlay, Keyframe, Project, migrate
from app.storage import new_id

from .test_audio_transitions import _project, _render
from .test_phase15 import frame_at

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")


def gif(colors, ms=200, size=(120, 80), fmt="GIF"):
    frames = [Image.new("RGB", size, c) for c in colors]
    buf = io.BytesIO()
    frames[0].save(buf, format=fmt, save_all=True, append_images=frames[1:], duration=ms, loop=0, **({"lossless": True} if fmt == "WEBP" else {}))
    return buf.getvalue()


def _export(tmp_path, overlays, *, files=None, effects=(), name="p24", secs=6, audio=None):
    tmp_path.mkdir(exist_ok=True)
    s, p, pdir, _ = _project(tmp_path, [("red", 0, {"start": 0, "source_in": 0, "source_out": secs})])
    fx = pdir / "fx"
    fx.mkdir(exist_ok=True)
    for aid, data in (files or {}).items():
        Image.open(io.BytesIO(data)).convert("RGBA").save(fx / f"{aid}.png")
        fximages.store_animation(data, fx, aid)
    d = p.model_dump(mode="json")
    d["timeline"]["overlays"] = [o.model_dump(mode="json") for o in overlays]
    d["effects"] = list(effects)
    if audio:
        d["audio"].update(audio)
    out, _ = _render(s, Project.model_validate(d), pdir, name)
    return out


def test_schema_12_defaults_and_limits():
    assert SCHEMA_VERSION >= 12
    assert migrate({"schema_version": 11, "id": new_id(), "name": "x"})["schema_version"] == SCHEMA_VERSION
    o = ImageOverlay(id=new_id(), asset=new_id(), start=0)
    assert (o.rotation, o.sound, o.animate) == (0, None, True)
    with pytest.raises(ValidationError):
        Keyframe(t=0, v=1, ease="curve")                               # a curve needs its numbers
    with pytest.raises(ValidationError):
        Keyframe(t=0, v=1, ease="curve", curve=(1.4, 0, 1, 1))         # time can't run backwards
    assert Keyframe(t=0, v=1, ease="linear", curve=(0, 0, 1, 1)).curve is None
    with pytest.raises(ValidationError):
        ImageOverlay(id=new_id(), asset=new_id(), start=0, sound="mute")


def test_bezier_matches_known_css_values():
    # cubic-bezier(.25,.1,.25,1) is CSS "ease"; (.42,0,.58,1) is ease-in-out (0.5 at the middle)
    assert look.bezier((0.42, 0, 0.58, 1), 0.5) == pytest.approx(0.5, abs=1e-6)
    assert look.bezier((0.25, 0.1, 0.25, 1), 0.5) == pytest.approx(0.8024, abs=1e-3)
    assert look.bezier((0, 0, 1, 1), 0.3) == pytest.approx(0.3, abs=1e-6)
    assert max(look.bezier((0.34, 1.56, 0.64, 1), i / 50) for i in range(51)) > 1.05   # overshoots


def test_long_keyframe_lists_agree_with_ffmpeg(tmp_path):
    """64 curved keyframes make a very long expression: FFmpeg must still read it, and agree."""
    kfs = [Keyframe(t=i * 0.05, v=0.2 + 0.6 * (i % 2), ease="curve", curve=(0.4, 0, 0.2, 1)) for i in range(64)]
    ov = ImageOverlay(id=new_id(), asset=new_id(), start=0, duration=3.4, size=0.1, keyframes={"x": kfs})
    steps, last = imageov.filter_steps(ov, 320, 180, 0, 3.4, 1, "0:v", "z")
    graph = ";".join(steps)
    assert len(graph) > ff.GRAPH_ARG_LIMIT
    white = tmp_path / "w.png"
    Image.new("RGBA", (32, 32), "white").save(white)
    out = tmp_path / "o.mkv"
    ff.run_ffmpeg("ffmpeg", ["-f", "lavfi", "-i", "color=c=black:s=320x180:r=20:d=3.4", "-loop", "1", "-framerate", "20",
                             "-t", "3.4", "-i", str(white), "-filter_complex", graph, "-map", f"[{last}]", "-c:v", "ffv1", str(out)])
    for t in (0.35, 1.0, 1.75, 2.6):
        f = frame_at(out, t, w=320, h=180)
        xs = np.nonzero((f > 128).all(axis=2).any(axis=0))[0]
        want = look.value_at(kfs, t, 0.5) * 320
        assert abs((xs.min() + xs.max() + 1) / 2 - want) <= 2.5, t


def test_a_turned_picture_keeps_its_centre_and_swaps_its_sides(tmp_path):
    aid = new_id()
    buf = io.BytesIO()
    Image.new("RGB", (200, 50), "white").save(buf, "PNG")
    ov = ImageOverlay(id=new_id(), asset=aid, start=0, duration=5, x=0.4, y=0.5, size=0.4,
                      keyframes={"rotation": [Keyframe(t=0, v=0), Keyframe(t=2, v=90)]})
    out = _export(tmp_path, [ov], files={aid: buf.getvalue()})

    def box(t):
        f = frame_at(out, t, w=320, h=180)
        ys, xs = np.nonzero((f > 128).all(axis=2))
        return xs.min(), xs.max(), ys.min(), ys.max()
    a, b = box(0.0), box(3.5)
    assert a[1] - a[0] > 3 * (a[3] - a[2])           # wide at first
    assert b[3] - b[2] > 3 * (b[1] - b[0])           # tall after a quarter turn
    assert abs((b[0] + b[1]) / 2 - 0.4 * 320) < 3 and abs((b[2] + b[3]) / 2 - 90) < 3   # same centre


@pytest.mark.parametrize("fmt", ["GIF", "WEBP"])
def test_animated_pictures_play_and_loop_in_the_export(tmp_path, fmt):
    aid = new_id()
    data = gif(["red", "lime", "blue"], ms=400, fmt=fmt)
    ov = ImageOverlay(id=new_id(), asset=aid, start=1.0, duration=4, size=0.5)
    out = _export(tmp_path, [ov], files={aid: data})
    m = {"ends": [0.4, 0.8, 1.2], "total": 1.2, "frames": 3}
    for u in (0.2, 0.6, 1.0, 1.4, 1.8, 3.4):
        px = frame_at(out, 1.0 + u, w=160, h=90)[45, 80]
        assert int(np.argmax(px)) == fximages.frame_at(m, u), (u, px)


def test_animation_off_shows_the_first_frame(tmp_path):
    aid = new_id()
    ov = ImageOverlay(id=new_id(), asset=aid, start=0, duration=4, size=0.5, animate=False)
    out = _export(tmp_path, [ov], files={aid: gif(["red", "lime", "blue"], ms=400)})
    assert int(np.argmax(frame_at(out, 0.6, w=160, h=90)[45, 80])) == 0


def test_animation_files(tmp_path):
    fx, aid = tmp_path / "fx", new_id()
    fx.mkdir()
    assert fximages.store_animation(gif(["red"]), fx, aid) is None and fximages.animation(fx, aid) is None
    m = fximages.store_animation(gif(["red", "lime"] * 200, ms=50), fx, aid)     # 400 frames: thinned, same length
    assert m["frames"] <= fximages.MAX_FRAMES and m["total"] == pytest.approx(20.0, abs=0.1)
    sheet = Image.open(fximages.anim_dir(fx) / f"{aid}.webp")
    assert sheet.width == m["cols"] * 120 and sheet.height == m["rows"] * 80
    assert fximages.store_animation(b"not a picture", fx, aid) is None


def _rms(path, a, b):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(a), "-t", str(b - a), "-i", str(path), "-ac", "1", "-f", "f32le", "pipe:1"],
                         capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32)
    return float(np.sqrt((x ** 2).mean()))


def test_a_picture_brings_its_sound(tmp_path):
    aid = new_id()
    buf = io.BytesIO()
    Image.new("RGB", (40, 40), "white").save(buf, "PNG")
    quiet = {"normalize": False}
    a = _export(tmp_path / "a", [ImageOverlay(id=new_id(), asset=aid, start=3, duration=2)], files={aid: buf.getvalue()}, audio=quiet)
    b = _export(tmp_path / "b", [ImageOverlay(id=new_id(), asset=aid, start=3, duration=2, sound="boom", sound_volume=1.0)],
                files={aid: buf.getvalue()}, audio=quiet)
    assert _rms(b, 3.0, 3.8) > _rms(a, 3.0, 3.8) + 0.05          # the boom
    assert abs(_rms(b, 1.0, 2.5) - _rms(a, 1.0, 2.5)) < 0.005    # and only there


def test_upload_tells_about_the_animation(server):
    pid = server.req("POST", "/api/projects", {"name": "gifs"})[1]["id"]
    st, d, _ = server.req("POST", f"/api/projects/{pid}/fx/images", raw=gif(["red", "lime"], ms=300))
    assert st == 201 and d["animation"]["frames"] == 2
    st, lst, _ = server.req("GET", f"/api/projects/{pid}/fx/images")
    assert lst["images"] == [d["id"]] and lst["animations"][d["id"]]["total"] == pytest.approx(0.6)
    st, _, h = server.req("GET", f"/api/projects/{pid}/fx/images/{d['id']}/sheet")
    assert st == 200
    assert server.req("GET", f"/api/projects/{pid}/fx/images/{new_id()}/sheet")[0] == 404
