"""What the copilot can notice in your footage (Phase 24). Everything runs on this computer.

* ``laughs``      laughter in a recording. Laughter is a run of short, evenly spaced bursts, three to
                  seven a second ("ha-ha-ha"); talking has bursts at a similar rate but unevenly
                  spaced. So this looks for evenly spaced bursts of similar strength, not for words. It's a
                  rule, not a trained model: loud regular noises (clapping, a drum loop) can fool it,
                  and quiet chuckles are missed, so results are offered as suggestions.
* ``scenes``      frame-exact moments where the picture changes completely (a new shot)
* ``highlights``  the best stretches of the edit: most exciting, funniest, or about a topic you
                  type (from the transcript), up to a length you choose, each with its reasons
* ``filmstrip``   small pictures along a recording, for the timeline
"""
from __future__ import annotations

import json
import math
import re
import subprocess
import threading
from collections import Counter
from pathlib import Path
from typing import Callable, Optional, Sequence

import numpy as np

from . import ffmpeg as ff
from .analysis import AUDIO_RATE, HOP, _stream, load_analysis
from .config import Settings
from .effects import edit_words
from .language import LAUGH_RE, _sentences, word_events
from .reactions import _runs, funny_moments, loudness, talk_for_media
from .schema import MediaAsset, Project
from .storage import atomic_write_json

LAUGH_VERSION = SCENE_VERSION = STRIP_VERSION = 1
FRAME = 0.01                    # seconds per value of the fine loudness curve


def _cache(project_dir: Path, name: str, version: int) -> Optional[dict]:
    try:
        d = json.loads((project_dir / "analysis" / name).read_text(encoding="utf-8"))
        return d if d.get("version") == version else None
    except (OSError, ValueError):
        return None


def _save(project_dir: Path, name: str, data: dict) -> None:
    (project_dir / "analysis").mkdir(exist_ok=True)
    atomic_write_json(project_dir / "analysis" / name, data, keep_backup=False)


def _source(project_dir: Path, asset: MediaAsset) -> Path:
    return project_dir / "media" / "original" / asset.stored_name


# ---------------------------------------------------------------- laughter
def envelope(settings: Settings, src: Path, cancel: Optional[threading.Event] = None) -> np.ndarray:
    """Loudness of the voice band every 10 ms (linear, 0..1)."""
    cmd = [settings.ffmpeg_bin, "-hide_banner", "-nostdin", "-v", "error", *ff.untrusted_input_args(src), "-vn", "-ac", "1",
           "-af", "highpass=f=200,lowpass=f=4000", "-ar", str(AUDIO_RATE), "-f", "s16le", "pipe:1"]
    n = int(AUDIO_RATE * FRAME)
    out: list[np.ndarray] = []
    rest = b""
    for data in _stream(cmd, n * 2 * 1000, cancel):
        data = rest + data
        k = len(data) // (n * 2) * n * 2
        rest = data[k:]
        if k:
            x = np.frombuffer(data[:k], "<i2").astype(np.float32).reshape(-1, n) / 32768
            out.append(np.sqrt((x * x).mean(axis=1)))
    return np.concatenate(out) if out else np.zeros(0, np.float32)


def _bursts(env: np.ndarray, gate: float) -> list[tuple[int, float, float]]:
    """(centre frame, height, how deep the dip before it is 0..1) of every loudness bump."""
    peaks: list[list[float]] = []
    low = np.inf
    n = len(env)
    r = 4
    is_top = np.ones(n, bool)
    for k in range(1, r + 1):
        is_top[k:] &= env[k:] >= env[:-k]
        is_top[:-k] &= env[:-k] > env[k:]
    last = 0
    for i in np.flatnonzero(is_top & (env > gate)):
        i = int(i)
        low = float(env[last:i + 1].min()) if i > last else np.inf
        if peaks and low > 0.7 * min(peaks[-1][1], env[i]):          # no real dip: the same burst
            if env[i] > peaks[-1][1]:
                peaks[-1][0], peaks[-1][1] = i, float(env[i])
                last = i
            continue
        depth = 1 - low / max(1e-9, min(peaks[-1][1] if peaks else env[i], float(env[i])))
        peaks.append([i, float(env[i]), depth])
        last = i
    return [(int(c), h, d) for c, h, d in peaks]


def find_laughs(env: np.ndarray, min_bursts: int = 5) -> list[dict]:
    """[{start, end, confidence}] in seconds, from the 10 ms loudness curve.

    A laugh is five or more bursts in a row that are evenly spaced (0.13-0.33 s apart), with clear
    dips between them, whose strength changes smoothly (a laugh swells and fades; syllables jump
    about). A beat that stays the same for more than nine seconds is a machine or music."""
    if len(env) < 60:
        return []
    k = np.hanning(7)
    env = np.convolve(env, k / k.sum(), mode="same")
    loud = float(np.percentile(env, 90))
    if loud < 0.004:                      # practically silent
        return []
    bursts = _bursts(env, max(float(np.percentile(env, 20)) * 2.0, loud * 0.15))
    out: list[dict] = []
    i = 0
    while i + min_bursts <= len(bursts):
        j, gaps = i, []
        while j + 1 < len(bursts):
            g = (bursts[j + 1][0] - bursts[j][0]) * FRAME
            jump = abs(math.log(bursts[j + 1][1] / bursts[j][1]))
            mid = float(np.median(gaps)) if gaps else g
            if not 0.13 <= g <= 0.33 or abs(g - mid) > 0.17 * mid or jump > 0.55 or bursts[j + 1][2] < 0.5:
                break
            gaps.append(g)
            j += 1
        count = j - i + 1
        if count < min_bursts:
            i += 1
            continue
        secs = (bursts[j][0] - bursts[i][0]) * FRAME
        even = float(np.std(gaps) / np.mean(gaps))
        steps = np.diff(np.log([h for _, h, _ in bursts[i:j + 1]]))
        rough = float(np.std(steps))
        if even < 0.12 and rough < 0.32 and secs <= 9:
            conf = min(0.95, 0.35 + 0.07 * (count - min_bursts) + 0.25 * (1 - even / 0.12) + 0.25 * (1 - rough / 0.32))
            out.append({"start": round(max(0.0, bursts[i][0] * FRAME - 0.1), 2), "end": round(min(len(env) * FRAME, bursts[j][0] * FRAME + 0.15), 2),
                        "confidence": round(conf, 2)})
        i = j + 1
    joined: list[dict] = []
    for x in out:
        if joined and x["start"] - joined[-1]["end"] < 0.5:
            joined[-1]["end"] = x["end"]
            joined[-1]["confidence"] = max(joined[-1]["confidence"], x["confidence"])
        else:
            joined.append(x)
    return joined


def laughs(settings: Settings, project_dir: Path, asset: MediaAsset, cancel=None) -> list[dict]:
    """Laughter in a recording (cached). Transcript words like "haha" count too."""
    name = f"laughs-{asset.id}.json"
    d = _cache(project_dir, name, LAUGH_VERSION)
    if d is None:
        found = find_laughs(envelope(settings, _source(project_dir, asset), cancel)) if asset.has_audio else []
        d = {"version": LAUGH_VERSION, "laughs": found}
        _save(project_dir, name, d)
    out = [dict(x) for x in d["laughs"]]
    words = (load_analysis(project_dir, asset.id) or {}).get("words") or []
    for w in words:
        if LAUGH_RE.match(w["text"].strip().strip(".,!?")) and not any(x["start"] - 0.5 <= w["start"] <= x["end"] + 0.5 for x in out):
            out.append({"start": w["start"], "end": round(max(w["end"], w["start"] + 0.5), 2), "confidence": 0.9})
    # a stretch full of ordinary words is talking, however even its rhythm
    keep = []
    for x in out:
        said = [w for w in words if x["start"] < (w["start"] + w["end"]) / 2 < x["end"] and not LAUGH_RE.match(w["text"].strip().strip(".,!?"))]
        if len(said) / max(0.5, x["end"] - x["start"]) < 1.6:
            keep.append(x)
    return sorted(keep, key=lambda x: x["start"])


# ---------------------------------------------------------------- scenes
def scenes(settings: Settings, project_dir: Path, asset: MediaAsset, on_progress: Callable[[float], None] = lambda f: None,
           cancel: Optional[threading.Event] = None, threshold: float = 0.3) -> list[float]:
    """Source times of the first frame of each new shot (cached, frame-exact)."""
    name = f"scenes-{asset.id}.json"
    d = _cache(project_dir, name, SCENE_VERSION)
    if d is not None:
        return d["cuts"]
    cuts: list[float] = []
    if asset.has_video:
        cmd = [settings.ffmpeg_bin, "-hide_banner", "-nostdin", "-v", "error", "-progress", "pipe:2", "-nostats",
               *ff.untrusted_input_args(_source(project_dir, asset)), "-an",
               "-vf", f"scale=160:90:flags=area,select='gt(scene,{threshold})',metadata=print:file=-", "-f", "null", "-"]
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

        def follow() -> None:
            assert proc.stderr is not None
            for line in proc.stderr:
                if cancel is not None and cancel.is_set():
                    proc.kill()
                    return
                if line.startswith("out_time_us="):
                    try:
                        on_progress(min(1.0, int(line.split("=")[1]) / 1e6 / max(asset.duration, 0.1)))
                    except ValueError:
                        pass
        t = threading.Thread(target=follow, daemon=True)
        t.start()
        assert proc.stdout is not None
        for line in proc.stdout:
            m = re.search(r"pts_time:([\d.]+)", line)
            if m:
                at = round(float(m.group(1)), 3)
                if at > 0.2 and (not cuts or at - cuts[-1] > 0.3):
                    cuts.append(at)
        proc.wait()
        t.join(timeout=5)
        if cancel is not None and cancel.is_set():
            raise ff.Cancelled("cancelled")
        if proc.returncode != 0:
            raise ff.FFmpegError("Couldn't look for scene changes in " + asset.original_name)
    _save(project_dir, name, {"version": SCENE_VERSION, "cuts": cuts})
    return cuts


def known_scenes(project: Project, project_dir: Path) -> tuple[list[dict], list[str]]:
    """Scene changes along the timeline, from recordings already scanned; and which aren't yet."""
    media = project.media_by_id()
    out, todo = [], []
    seen: set[str] = set()
    for tr in project.timeline.tracks:
        if tr.kind != "video" or tr.hidden:
            continue
        for c in tr.clips:
            if c.media_id not in media:
                continue
            d = _cache(project_dir, f"scenes-{c.media_id}.json", SCENE_VERSION)
            if d is None:
                if c.media_id not in seen:
                    todo.append(c.media_id)
                seen.add(c.media_id)
                continue
            for s in d["cuts"]:
                if c.source_in + 0.05 < s < c.source_out - 0.05:
                    out.append({"t": round(c.start + (s - c.source_in) / c.speed, 3), "clip_id": c.id, "track_id": tr.id})
    return sorted(out, key=lambda x: x["t"]), todo


# ---------------------------------------------------------------- filmstrip
STRIP_H = 72
STRIP_MAX = 300
_strip_lock = threading.Lock()


def filmstrip(settings: Settings, project_dir: Path, asset: MediaAsset) -> Optional[dict]:
    """Pictures along the recording on one sheet: {interval, count, cols, w, h}. None without a picture."""
    if not asset.has_video or asset.duration <= 0:
        return None
    d = project_dir / "media" / "thumbs"
    meta, sheet = d / f"{asset.id}.strip.json", d / f"{asset.id}.strip.jpg"
    with _strip_lock:                    # two tabs asking at once make it once
        if meta.is_file() and sheet.is_file():
            try:
                m = json.loads(meta.read_text(encoding="utf-8"))
                if m.get("version") == STRIP_VERSION:
                    return m
            except (OSError, ValueError):
                pass
        d.mkdir(parents=True, exist_ok=True)
        count = max(1, min(STRIP_MAX, math.ceil(asset.duration)))
        interval = asset.duration / count
        w = max(2, int(round(STRIP_H * (asset.width or 16) / (asset.height or 9) / 2)) * 2)
        cols = min(20, count)
        rows = math.ceil(count / cols)
        # long recordings: only the video's own key pictures (a few seconds apart), far faster
        quick = ["-skip_frame", "nokey"] if asset.duration > 900 else []
        tmp = d / f"{asset.id}.strip.partial.jpg"
        ff.run_ffmpeg(settings.ffmpeg_bin, [
            *quick, *ff.untrusted_input_args(_source(project_dir, asset)), "-an",
            "-vf", f"fps=1/{interval:.6f}:round=up:start_time=0,scale={w}:{STRIP_H}:flags=area,tpad=stop_mode=clone:stop={count},"
                   f"tile={cols}x{rows}:nb_frames={count}",
            "-frames:v", "1", "-q:v", "5", str(tmp)], timeout=900)
        from .storage import replace_retry
        replace_retry(tmp, sheet)
        m = {"version": STRIP_VERSION, "interval": round(interval, 6), "count": count, "cols": cols, "rows": rows, "w": w, "h": STRIP_H}
        atomic_write_json(meta, m, keep_backup=False)
        return m


# ---------------------------------------------------------------- highlights
STEP = 0.1
_STOP: Optional[set[str]] = None


def _stem(w: str) -> str:
    """Rough word stem, so "bosses" finds "boss" and "winning" finds "win"."""
    w = re.sub(r"[^a-z0-9]", "", w.lower())
    for end in ("ings", "ing", "edly", "ed", "ies", "es", "ly", "s"):
        if w.endswith(end) and len(w) - len(end) >= 3 and not w.endswith("ss"):
            w = w[:-len(end)] + ("y" if end == "ies" else "")
            break
    if len(w) > 3 and w[-1] == w[-2] and w[-1] not in "sl":
        w = w[:-1]
    return w


def _stop() -> set[str]:
    global _STOP
    if _STOP is None:
        from .publish import STOP
        from .thumb_analysis import STOPWORDS
        _STOP = {_stem(w) for w in STOP | set(STOPWORDS)}
    return _STOP


def topics(project: Project, project_dir: Path, n: int = 12) -> list[dict]:
    """What the video talks about most: [{word, count}] (said at least twice)."""
    count: Counter = Counter()
    shown: dict[str, Counter] = {}
    for w in edit_words(project, project_dir):
        s = _stem(w["text"])
        if len(s) < 3 or s in _stop() or s.isdigit():
            continue
        count[s] += 1
        shown.setdefault(s, Counter())[re.sub(r"[^\w'-]", "", w["text"]).lower()] += 1
    return [{"word": shown[s].most_common(1)[0][0], "count": c} for s, c in count.most_common(n) if c >= 2]


def _norm01(a: np.ndarray) -> np.ndarray:
    lo, hi = float(np.percentile(a, 10)), float(np.percentile(a, 97))
    return np.clip((a - lo) / (hi - lo), 0, 1) if hi - lo > 1e-6 else np.zeros_like(a)


def _curves(project: Project, settings: Settings, project_dir: Path, n: int) -> dict[str, np.ndarray]:
    """Per STEP along the edit: how loud, how much moves (when analysed), laughing."""
    media = project.media_by_id()
    loud, move, laugh = np.full(n, -90.0), np.zeros(n), np.zeros(n)
    for tr in project.timeline.tracks:
        if (tr.kind == "audio" and (tr.muted or tr.role == "music")) or (tr.kind == "video" and tr.hidden):
            continue
        for c in tr.clips:
            a = media.get(c.media_id)
            if a is None:
                continue
            idx = np.arange(max(0, int(c.start / STEP)), min(n, int(c.end / STEP)))
            src = c.source_in + (idx * STEP - c.start) * c.speed
            if tr.kind == "audio" and a.has_audio:
                db = loudness(settings, project_dir, a)
                if len(db):
                    loud[idx] = np.maximum(loud[idx], db[np.clip((src / HOP).astype(int), 0, len(db) - 1)])
                for x in laughs(settings, project_dir, a):
                    laugh[idx[(src >= x["start"]) & (src <= x["end"])]] = x["confidence"]
            elif tr.kind == "video":
                m = np.asarray((load_analysis(project_dir, a.id) or {}).get("motion") or [], np.float64)
                if m.size > 2:
                    m = m / max(1e-6, float(np.percentile(m, 95)))
                    move[idx] = np.maximum(move[idx], np.clip(m[np.clip((src / HOP).astype(int), 0, m.size - 1)], 0, 1))
    return {"loud": _norm01(loud) if (loud > -89).any() else np.zeros(n), "move": move, "laugh": laugh, "heard": loud > -60}


def _pieces(project: Project, settings: Settings, project_dir: Path, D: float, words: list[dict]) -> list[tuple[float, float]]:
    """The edit cut where nobody is mid-sentence: sentences when there's a transcript, else talking
    and pauses; long stretches are split so a highlight never has to be all or nothing."""
    marks: set[float] = {0.0, D}
    if words:
        for s in _sentences(words):
            marks.add(max(0.0, s[0]["start"] - 0.15))
            marks.add(min(D, s[-1]["end"] + 0.25))
    else:
        media = project.media_by_id()
        for tr in project.timeline.tracks:
            if tr.kind != "audio" or tr.muted or tr.role == "music":
                continue
            for c in tr.clips:
                if c.media_id not in media:
                    continue
                for a, b in talk_for_media(settings, project_dir, media[c.media_id]):
                    for t, pad in ((a, -0.15), (b, 0.2)):
                        if c.source_in < t < c.source_out:
                            marks.add(round(min(D, max(0.0, c.start + (t - c.source_in) / c.speed + pad)), 3))
    ms = sorted(marks)
    out: list[tuple[float, float]] = []
    for a, b in zip(ms, ms[1:]):
        if b - a < 0.4 and out:                    # crumbs belong to what came before
            out[-1] = (out[-1][0], b)
            continue
        k = max(1, math.ceil((b - a) / 6))
        out += [(a + (b - a) * i / k, a + (b - a) * (i + 1) / k) for i in range(k)]
    return out


KINDS = ("exciting", "funny", "topic")


def highlights(project: Project, settings: Settings, project_dir: Path, *, target: float = 30.0, kind: str = "exciting",
               query: str = "") -> dict:
    """The best stretches of the edit, in order, adding up to about ``target`` seconds."""
    D = project.timeline.duration
    if D < 1:
        return {"moments": [], "total": 0.0, "note": "The timeline is empty."}
    n = max(1, int(math.ceil(D / STEP)))
    cur = _curves(project, settings, project_dir, n)
    words = edit_words(project, project_dir)
    ev = word_events(words)
    pieces = _pieces(project, settings, project_dir, D, words)
    react = np.zeros(n)
    for m in funny_moments(project, settings, project_dir):
        react[int(m["reaction"] / STEP):int(m["end"] / STEP)] = m["score"] / 100
    terms: list[str] = []
    if kind == "topic":
        terms = [s for s in (_stem(t) for t in query.split()) if len(s) >= 2 and s not in _stop()] or [s for s in (_stem(t) for t in query.split()) if s]
        if not words:
            return {"moments": [], "total": 0.0, "needs": "transcript", "note": "Finding a topic needs the words that were said. Transcribe the video first."}
        if not terms:
            return {"moments": [], "total": 0.0, "note": "Type what to look for, like “boss fight”."}
    rows = []
    for a, b in pieces:
        i, j = int(a / STEP), max(int(a / STEP) + 1, int(b / STEP))
        loud, move, lgh, rc = (float(cur["loud"][i:j].mean()), float(cur["move"][i:j].mean()), float(cur["laugh"][i:j].mean()), float(react[i:j].mean()))
        said = {k: sum(1 for t in ts if a <= t < b) for k, ts in ev.items()}
        why: list[tuple[float, str]] = []
        if rc > 0.15:
            why.append((rc * 1.4, "big reaction"))
        if lgh > 0.15:
            why.append((lgh * (2.4 if kind == "funny" else 1.2), "laughter"))
        if said["exclaim"]:
            why.append((0.45 + 0.1 * said["exclaim"], "excited words"))
        if said["punchlines"] or said["laughs"]:
            why.append((0.8 if kind == "funny" else 0.4, "a punchline"))
        if loud > 0.6:
            why.append((0.8 * loud * (0.5 if kind == "funny" else 1), "loud, lively sound"))
        if move > 0.45:
            why.append((0.8 * move * (0.3 if kind == "funny" else 1), "lots of action on screen"))
        base = 0.35 * loud + 0.35 * move
        score = base + sum(s for s, _ in why)
        if kind == "topic":
            toks = [_stem(w["text"]) for w in words if a <= w["start"] < b]
            hits = sum(1 for t in toks if any(t == q or (len(q) >= 4 and t.startswith(q)) for q in terms))
            each = sum(1 for q in terms if any(t == q or (len(q) >= 4 and t.startswith(q)) for t in toks))
            score = 0.0 if not hits else 3.0 * each / len(terms) + 0.5 * hits + 0.25 * score
            why = [(9.0, f"says “{query.strip()[:40]}”" if len(terms) == 1 else f"{each} of your {len(terms)} words")] + why if hits else []
        if not cur["heard"][i:j].any() and move < 0.2:
            score *= 0.2                                    # silence with nothing happening
        rows.append({"a": a, "b": b, "score": score, "why": [w for _, w in sorted(why, key=lambda x: -x[0])[:3]]})
    if not rows or max(r["score"] for r in rows) <= 0:
        return {"moments": [], "total": 0.0, "note": f"Nothing about “{query.strip()[:40]}” was said in this edit." if kind == "topic" else "Nothing stood out."}
    best = max(r["score"] for r in rows)
    if kind == "funny" and not any(("laughter" in r["why"] or "a punchline" in r["why"] or "big reaction" in r["why"]) for r in rows):
        return {"moments": [], "total": 0.0, "note": "No laughter or big reactions were found."}
    target = max(1.0, min(target, D))
    # take the best pieces first; a piece next to one already taken gets a little lift, so the
    # result is a few whole moments rather than a hundred fragments
    taken: set[int] = set()
    total = 0.0
    while total < target - 0.25:
        pick, val = -1, 0.0
        for k, r in enumerate(rows):
            if k in taken:
                continue
            near = (k - 1 in taken) + (k + 1 in taken)
            v = r["score"] + 0.3 * near * best * (0.3 if kind == "topic" else 1)
            if r["b"] - r["a"] > (target - total) * 1.5 and taken:
                v *= 0.3
            if v > val:
                pick, val = k, v
        if pick < 0 or (taken and val < 0.12 * best) or (kind == "topic" and rows[pick]["score"] <= 0 and val < 0.3 * best):
            break
        taken.add(pick)
        total += rows[pick]["b"] - rows[pick]["a"]
    out: list[dict] = []
    for k in sorted(taken):
        r = rows[k]
        if out and r["a"] - out[-1]["end"] < 0.05:
            out[-1]["end"] = round(r["b"], 2)
            out[-1]["_s"].append(r["score"])
            out[-1]["why"] = list(dict.fromkeys(out[-1]["why"] + r["why"]))[:3]
        else:
            out.append({"start": round(r["a"], 2), "end": round(r["b"], 2), "why": r["why"], "_s": [r["score"]]})
    for m in out:
        m["score"] = int(round(100 * min(1.0, max(m.pop("_s")) / best)))
        m["why"] = m["why"] or ["the liveliest part around here"]
    # too long by more than a little: shorten the last-ranked moment rather than overshoot
    over = sum(m["end"] - m["start"] for m in out) - target * 1.15
    if over > 0:
        w = min(out, key=lambda m: m["score"] - (m["end"] - m["start"]) * 0.01)
        w["end"] = round(max(w["start"] + 1.5, w["end"] - over), 2)
    return {"moments": out, "total": round(sum(m["end"] - m["start"] for m in out), 2), "note": None,
            "used": {"transcript": bool(words), "motion": bool(cur["move"].any()), "laughs": bool(cur["laugh"].any())}}


def edit_laughs(project: Project, settings: Settings, project_dir: Path) -> list[dict]:
    """Laughter along the timeline."""
    media = project.media_by_id()
    out = []
    for tr in project.timeline.tracks:
        if tr.kind != "audio" or tr.muted or tr.role == "music":
            continue
        for c in tr.clips:
            if c.media_id not in media:
                continue
            for x in laughs(settings, project_dir, media[c.media_id]):
                a, b = max(x["start"], c.source_in), min(x["end"], c.source_out)
                if b - a > 0.3:
                    out.append({"start": round(c.start + (a - c.source_in) / c.speed, 2), "end": round(c.start + (b - c.source_in) / c.speed, 2),
                                "confidence": x["confidence"]})
    out.sort(key=lambda x: x["start"])
    merged: list[dict] = []
    for x in out:                       # two microphones hear the same laugh
        if merged and x["start"] < merged[-1]["end"] + 0.3:
            merged[-1]["end"] = max(merged[-1]["end"], x["end"])
            merged[-1]["confidence"] = max(merged[-1]["confidence"], x["confidence"])
        else:
            merged.append(x)
    return merged
