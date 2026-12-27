"""Phase 24: what the copilot notices — laughter, scene changes, highlights, filmstrips.
Built from made-up sounds and pictures with known answers."""
from __future__ import annotations

import os
import shutil
import subprocess
import wave
from pathlib import Path

import numpy as np
import pytest

from app import senses
from app.config import Settings
from app.media import build_asset
from app.schema import Clip, Project
from app.projects import ProjectStore
from app.storage import atomic_write_json, new_id

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")
RATE = 16000
rng = np.random.default_rng(5)


def voice(dur, f0=170.0):
    t = np.arange(int(dur * RATE)) / RATE
    x = sum(np.sin(2 * np.pi * f0 * k * t + k) / k for k in range(1, 18))
    return x / np.abs(x).max()


def bursts(times, lens, amps, total):
    env = np.zeros(int(total * RATE))
    for t, d, a in zip(times, lens, amps):
        i, n = int(t * RATE), int(d * RATE)
        n = min(n, len(env) - i)
        if n > 0:
            env[i:i + n] = np.maximum(env[i:i + n], a * np.hanning(n))
    return env * voice(total) + rng.normal(0, 0.0015, int(total * RATE))


def laughing(total=1.8, rate=4.8):
    """ha-ha-ha: even bursts that fade away, with a little human wobble."""
    n = int(total * rate)
    t = np.arange(n) / rate + rng.normal(0, 0.006, n)
    return bursts(np.maximum(0, t), [0.12] * n, 0.75 * np.exp(-np.arange(n) / 9), total + 0.1)


def talking(total):
    """Syllables at a similar average rate, but uneven in length, spacing and strength."""
    times, t = [], 0.0
    while t < total - 0.3:
        times.append(t)
        t += float(rng.choice([0.11, 0.16, 0.2, 0.27, 0.36, 0.5])) * rng.uniform(0.85, 1.2)
    return bursts(times, rng.uniform(0.07, 0.26, len(times)), rng.uniform(0.2, 0.6, len(times)), total)


def env_of(x):
    n = int(RATE * senses.FRAME)
    x = x[:len(x) // n * n].reshape(-1, n)
    return np.sqrt((x ** 2).mean(axis=1))


def wav(path: Path, x):
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE)
        w.writeframes((np.clip(x, -1, 1) * 32000).astype("<i2").tobytes())


def test_laughter_is_found_and_talking_is_not():
    x = np.concatenate([talking(12), laughing(), talking(10), laughing(1.4, 5.6), talking(8)])
    got = senses.find_laughs(env_of(x))
    want = [(12.0, 13.9), (23.9, 25.4)]
    for a, b in want:
        assert any(g["start"] < b and g["end"] > a for g in got), (got, (a, b))
    wrong = [g for g in got if not any(g["start"] < b + 0.6 and g["end"] > a - 0.6 for a, b in want)]
    assert len(wrong) <= 1, got


def test_a_long_minute_of_talking_gives_next_to_no_false_laughs():
    assert len(senses.find_laughs(env_of(talking(90)))) <= 2


def test_silence_noise_and_a_steady_machine_are_not_laughter():
    assert senses.find_laughs(np.zeros(3000)) == []
    assert senses.find_laughs(env_of(rng.normal(0, 0.1, RATE * 20))) == []
    n = int(20 * 4)
    assert senses.find_laughs(env_of(bursts(np.arange(n) / 4, [0.1] * n, [0.6] * n, 20))) == []   # 20 s of the same beat


@pytest.mark.skipif(not os.environ.get("RJCLIP_TEST_PIPER_DIR"), reason="needs the offline voice")
def test_real_speech_from_the_offline_voice_isnt_called_laughter(tmp_path):
    from app import voiceover as VO
    d = Path(os.environ["RJCLIP_TEST_PIPER_DIR"])
    exe = next(d.rglob("piper"), None)
    model = next(d.rglob("*.onnx"), None)
    if not exe or not model or not exe.is_file():
        pytest.skip("offline voice not found")
    text = ("So today we are looking at the new update, and honestly I did not expect it to change this much. First we need to find the key, "
            "then we go back to the house and open the door. If you have played it before you know what happens next. ") * 3
    out = tmp_path / "v.wav"
    subprocess.run([str(exe), "-m", str(model), "-f", str(out)], input=text.encode(), check=True, capture_output=True)
    s = Settings(workspace=tmp_path)
    env = senses.envelope(s, out)
    secs = len(env) * senses.FRAME
    found = senses.find_laughs(env)
    assert secs > 15 and sum(x["end"] - x["start"] for x in found) < 0.08 * secs, found
    del VO


def _setup(tmp_path, video: str, secs: float, sound=None, words=None, motion=None):
    s = Settings(workspace=tmp_path)
    st = ProjectStore(tmp_path / "projects")
    p = st.create("t")
    pdir = st.dir(p.id)
    orig = pdir / "media" / "original"
    orig.mkdir(parents=True, exist_ok=True)
    mid = new_id()
    f = orig / f"{mid}.mp4"
    a = tmp_path / "a.wav"
    wav(a, sound if sound is not None else np.zeros(int(secs * RATE)))
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", video, "-i", str(a), "-t", str(secs), "-c:v", "libx264", "-preset", "ultrafast",
                    "-pix_fmt", "yuv420p", "-c:a", "aac", str(f)], check=True)
    asset = build_asset(s, mid, f, "t.mp4")
    tl = p.timeline
    link = new_id()
    for kind in ("video", "audio"):
        tr = next(t for t in tl.tracks if t.kind == kind)
        tr.clips.append(Clip(id=new_id(), media_id=mid, start=0, source_in=0, source_out=asset.duration, link_id=link))
    p = Project.model_validate({**p.model_dump(mode="json"), "media": [asset.model_dump(mode="json")], "timeline": tl.model_dump(mode="json")})
    if words is not None or motion is not None:
        from app.analysis import ANALYSIS_VERSION, analysis_path
        ap = analysis_path(pdir, mid)
        ap.parent.mkdir(exist_ok=True)
        atomic_write_json(ap, {"version": ANALYSIS_VERSION, "media_id": mid, "duration": asset.duration, "hop": 0.05, "rms_db": [], "motion": motion or [], "cuts": [],
                               "words": words or []})
    return s, p, pdir, asset


def test_scene_changes_are_frame_exact(tmp_path):
    v = "color=red:s=320x180:r=25:d=2[a];color=blue:s=320x180:r=25:d=3[b];testsrc2=s=320x180:r=25:d=3[c];[a][b][c]concat=n=3"
    s, p, pdir, m = _setup(tmp_path, v, 8)
    assert senses.known_scenes(p, pdir) == ([], [m.id])
    seen = []
    cuts = senses.scenes(s, pdir, m, on_progress=seen.append)
    assert len(cuts) == 2 and abs(cuts[0] - 2) < 0.03 and abs(cuts[1] - 5) < 0.03, cuts
    c = next(t for t in p.timeline.tracks if t.kind == "video").clips[0]
    c.source_in, c.source_out, c.start, c.speed = 1.0, 8.0, 10.0, 2.0         # trimmed, moved and sped up
    got, todo = senses.known_scenes(p, pdir)
    assert not todo and [g["t"] for g in got] == pytest.approx([10.5, 12.0], abs=0.02)


def test_filmstrip_pictures_are_at_the_right_times(tmp_path):
    from PIL import Image
    v = "color=red:s=320x180:r=25:d=4[a];color=lime:s=320x180:r=25:d=4[b];color=blue:s=320x180:r=25:d=4[c];[a][b][c]concat=n=3"
    s, p, pdir, m = _setup(tmp_path, v, 12)
    d = senses.filmstrip(s, pdir, m)
    im = Image.open(pdir / "media" / "thumbs" / f"{m.id}.strip.jpg").convert("RGB")
    assert d["count"] >= 12 and im.size == (d["cols"] * d["w"], d["rows"] * d["h"])
    for i in range(d["count"]):
        t = i * d["interval"]
        px = im.getpixel(((i % d["cols"]) * d["w"] + d["w"] // 2, (i // d["cols"]) * d["h"] + d["h"] // 2))
        if min(abs(t - 4), abs(t - 8)) > 0.6:
            assert int(np.argmax(px)) == int(t // 4), (i, t, px)
    assert senses.filmstrip(s, pdir, m) == d                                  # kept, not made again


def W(text, t, d=0.3):
    return {"text": text, "start": t, "end": t + d, "p": 1.0}


def _talk(lines):
    out = []
    for t, line in lines:
        for i, w in enumerate(line.split()):
            out.append(W(w, t + i * 0.35))
    return out


def test_highlights_find_the_loud_exciting_part(tmp_path):
    x = talking(40) * 0.12
    x[20 * RATE:26 * RATE] *= 7
    s, p, pdir, m = _setup(tmp_path, "color=gray:s=160x90:r=10", 40, sound=x)
    h = senses.highlights(p, s, pdir, target=8)
    assert h["moments"] and 5 <= h["total"] <= 10, h
    best = max(h["moments"], key=lambda k: k["score"])
    assert best["start"] < 26 and best["end"] > 20, h
    inside = sum(max(0, min(k["end"], 26.5) - max(k["start"], 19.5)) for k in h["moments"])
    assert inside > 0.6 * h["total"], h
    assert all(a["end"] <= b["start"] for a, b in zip(h["moments"], h["moments"][1:]))


def test_highlights_about_a_topic(tmp_path):
    words = _talk([(1, "welcome back to the channel everyone."), (8, "this sword is really sharp."), (15, "now the boss fight begins."),
                   (20, "the bosses here are huge."), (28, "let us cook some dinner."), (34, "thanks for watching.")])
    s, p, pdir, m = _setup(tmp_path, "color=gray:s=160x90:r=10", 38, sound=talking(38) * 0.3, words=words)
    h = senses.highlights(p, s, pdir, target=12, kind="topic", query="boss")
    assert h["moments"] and all(k["end"] > 14 and k["start"] < 23 for k in h["moments"]), h
    assert "boss" in h["moments"][0]["why"][0]
    none = senses.highlights(p, s, pdir, target=12, kind="topic", query="submarine")
    assert none["moments"] == [] and "submarine" in none["note"]
    assert senses.topics(p, pdir)[0]["word"].startswith("boss")


def test_topic_without_a_transcript_says_what_it_needs(tmp_path):
    s, p, pdir, m = _setup(tmp_path, "color=gray:s=160x90:r=10", 6)
    assert senses.highlights(p, s, pdir, kind="topic", query="boss")["needs"] == "transcript"


def test_stems():
    assert senses._stem("Bosses!") == senses._stem("boss") and senses._stem("winning") == senses._stem("win")
    assert senses._stem("stories") == senses._stem("story")


# ---------------------------------------------------------------- built-in music
def test_built_in_music_loops_and_is_evenly_loud():
    from app import musiclib as M
    assert len({t.id for t in M.TRACKS}) == len(M.TRACKS) >= 8
    for t in (M.BY_ID["level-up"], M.BY_ID["soft-focus"]):
        x = t.make()
        assert abs(len(x) / M.SR - t.duration) < 0.02 and x.shape[1] == 2
        rms = 20 * np.log10(np.sqrt((x ** 2).mean()))
        assert -21 < rms < -15 and np.abs(x).max() <= 0.9
        steps = np.abs(np.diff(x[:, 0]))
        assert np.abs(x[0] - x[-1]).max() <= np.percentile(steps, 99.9) + 0.02      # no click where it loops
        assert np.array_equal(x, t.make())                                           # the same every time


def test_music_api(server):
    st, d, _ = server.req("GET", "/api/music")
    assert st == 200 and len(d["tracks"]) >= 8 and {"name", "mood", "good_for", "bpm", "duration"} <= set(d["tracks"][0])
    pid = server.req("POST", "/api/projects", {"name": "m"})[1]["id"]
    st, r, _ = server.req("POST", f"/api/projects/{pid}/music/use", {"id": "level-up"})
    assert st == 201 and r["media"]["has_audio"] and not r["media"]["has_video"] and abs(r["media"]["duration"] - 54.86) < 0.1
    st, r2, _ = server.req("POST", f"/api/projects/{pid}/music/use", {"id": "level-up"})
    assert r2["duplicate"] and r2["media"]["id"] == r["media"]["id"]
    assert server.req("POST", f"/api/projects/{pid}/music/use", {"id": "../x"})[0] == 404
    assert server.req("GET", "/api/music/nope.flac")[0] == 404


def test_scan_highlights_and_scenes_api(server, tmp_path):
    f = tmp_path / "v.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=red:s=160x90:r=25:d=3[a];color=blue:s=160x90:r=25:d=3[b];[a][b]concat=n=2",
                    "-f", "lavfi", "-i", "sine=f=300:d=6", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-shortest", str(f)], check=True)
    pid = server.req("POST", "/api/projects", {"name": "s"})[1]["id"]
    up = server.req("POST", f"/api/projects/{pid}/media?filename=v.mp4", raw=f.read_bytes())[1]
    server.wait_job(up["job_id"])
    mid = up["media"]["id"]
    p = server.req("GET", f"/api/projects/{pid}")[1]
    tl = p["timeline"]
    for kind in ("video", "audio"):
        next(t for t in tl["tracks"] if t["kind"] == kind)["clips"] = [{"id": new_id(), "media_id": mid, "start": 0, "source_in": 0, "source_out": 6}]
    assert server.req("PUT", f"/api/projects/{pid}/timeline", {"base_edit_revision": p["edit_revision"], "timeline": tl, "output": p["output"]})[0] == 200
    assert server.req("GET", f"/api/projects/{pid}/scenes")[1]["unscanned"] == [mid]
    st, j, _ = server.req("POST", f"/api/projects/{pid}/copilot/scan", {"want": ["scenes", "sound", "laughs"]})
    assert st == 202
    assert server.wait_job(j["id"])["status"] == "succeeded"
    sc = server.req("GET", f"/api/projects/{pid}/scenes")[1]
    assert sc["unscanned"] == [] and [round(s["t"]) for s in sc["scenes"]] == [3]
    assert server.req("POST", f"/api/projects/{pid}/highlights", {"target": 4})[0] == 200
    assert server.req("POST", f"/api/projects/{pid}/highlights", {"kind": "topic", "query": "x"})[1]["needs"] == "transcript"
    assert server.req("GET", f"/api/projects/{pid}/laughs")[1] == {"laughs": []}
    assert server.req("GET", f"/api/projects/{pid}/topics")[1] == {"topics": []}
    st, m, _ = server.req("GET", f"/api/projects/{pid}/media/{mid}/filmstrip")
    assert st == 200 and m["count"] == 6
    assert server.req("GET", f"/api/projects/{pid}/media/{mid}/filmstrip.jpg")[0] == 200
    assert server.req("POST", f"/api/projects/{pid}/copilot/scan", {"want": ["everything"]})[0] in (400, 422)
