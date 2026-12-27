"""Pictures in a project's fx folder (pop-ups and picture overlays), still or animated (Phase 24).

Every picture is stored as ``fx/<id>.png`` (its first frame), which is all a still needs. An
animated GIF, WebP or APNG also gets, in ``fx/anim/``:

* ``<id>.png``   the whole animation as an APNG: what the export plays (keeps see-through parts)
* ``<id>.webp``  every frame on one sheet: what the editor's preview draws, so the preview shows
                 the exact frame for the playhead instead of the browser's own endless loop
* ``<id>.json``  the frame times and the sheet's layout
"""
from __future__ import annotations

import bisect
import io
import json
from pathlib import Path
from typing import Optional

from .storage import atomic_write_json

MAX_FRAMES = 240          # longer animations keep their length but skip frames
MAX_READ = 1500
MAX_SIDE = 960            # export size of an animation
SHEET_W = 320             # one frame on the preview sheet
COLS = 16
MAX_PIXELS = 400_000_000  # all frames together, before shrinking (a decompression bomb guard)


def anim_dir(fx: Path) -> Path:
    return fx / "anim"


def store_animation(data: bytes, fx: Path, aid: str) -> Optional[dict]:
    """Write the animation files for ``data`` if it is an animation. None for a still picture."""
    from PIL import Image
    try:
        im = Image.open(io.BytesIO(data))
        n = int(getattr(im, "n_frames", 1))
    except Exception:  # noqa: BLE001 - not something Pillow can read: treat it as a still
        return None
    if n < 2 or im.width * im.height * min(n, MAX_READ) > MAX_PIXELS:
        return None
    k = min(1.0, MAX_SIDE / max(im.size))
    size = (max(2, round(im.width * k)), max(2, round(im.height * k)))
    step = max(1, -(-min(n, MAX_READ) // MAX_FRAMES))
    frames, times = [], []
    for i in range(min(n, MAX_READ)):
        try:
            im.seek(i)
            im.load()          # a WebP only knows a frame's length once it's decoded
        except (EOFError, OSError):
            break
        ms = im.info.get("duration") or 100
        ms = 100 if ms < 20 else float(ms)     # browsers play "0 delay" GIFs at 10 fps: do the same
        if i % step == 0:
            frames.append(im.convert("RGBA").resize(size, Image.LANCZOS) if k < 1 else im.convert("RGBA"))
            times.append(ms)
        else:
            times[-1] += ms
    if len(frames) < 2:
        return None
    d = anim_dir(fx)
    d.mkdir(parents=True, exist_ok=True)
    ms = [int(round(t)) for t in times]
    frames[0].save(d / f"{aid}.png", save_all=True, append_images=frames[1:], duration=ms, loop=0,
                   disposal=1, blend=0)
    sw = min(SHEET_W, size[0])
    sh = max(2, round(size[1] * sw / size[0]))
    rows = -(-len(frames) // COLS)
    sheet = Image.new("RGBA", (sw * min(COLS, len(frames)), sh * rows), (0, 0, 0, 0))
    for i, f in enumerate(frames):
        sheet.paste(f.resize((sw, sh), Image.BILINEAR), ((i % COLS) * sw, (i // COLS) * sh))
    sheet.save(d / f"{aid}.webp", quality=82, method=2)
    ends, t = [], 0.0
    for x in ms:
        t += x / 1000
        ends.append(round(t, 4))
    meta = {"frames": len(frames), "ends": ends, "total": ends[-1], "cols": min(COLS, len(frames)), "rows": rows,
            "w": size[0], "h": size[1]}
    atomic_write_json(d / f"{aid}.json", meta, keep_backup=False)
    return meta


def meta(fx: Path, aid: str) -> Optional[dict]:
    try:
        return json.loads((anim_dir(fx) / f"{aid}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def frame_at(m: dict, u: float) -> int:
    """Which frame shows ``u`` seconds after the picture appeared (it loops)."""
    u = max(0.0, u) % m["total"]
    return min(m["frames"] - 1, bisect.bisect_right(m["ends"], u + 1e-9))


def animation(fx: Path, aid: str) -> Optional[Path]:
    """The APNG to play in the export, or None for a still."""
    p = anim_dir(fx) / f"{aid}.png"
    return p.resolve() if p.is_file() and meta(fx, aid) else None


def copy(src_fx: Path, dst_fx: Path, aid: str) -> None:
    """Take an animation along when its picture is copied (e.g. from My library)."""
    import shutil
    for ext in ("png", "webp", "json"):
        s = anim_dir(src_fx) / f"{aid}.{ext}"
        if s.is_file():
            anim_dir(dst_fx).mkdir(parents=True, exist_ok=True)
            shutil.copyfile(s, anim_dir(dst_fx) / s.name)
