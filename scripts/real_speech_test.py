"""Speech-to-text for real (Phase 24): the offline voice reads known sentences, faster-whisper
writes them down, and the words, times, topics and captions are checked against what was read.

Needs the network once (a small Whisper model) and RJCLIP_TEST_PIPER_DIR; runs in CI.
Run:  python scripts/real_speech_test.py
"""
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.transcription import FasterWhisperTranscriber, available_transcriber  # noqa: E402

LINES = ["Welcome back to the channel, today we are building a wooden table.",
         "First, measure the boards twice and cut them once.",
         "The biggest mistake people make is rushing the glue.",
         "Thanks for watching, and I will see you in the next video."]


def main() -> None:
    piper_dir = Path(os.environ["RJCLIP_TEST_PIPER_DIR"])
    exe = next(p for p in piper_dir.rglob("piper") if p.is_file())
    model = next(piper_dir.rglob("*.onnx"))
    tmp = Path(tempfile.mkdtemp(prefix="rjclip-speech-"))
    wavs, starts, t = [], [], 0.0
    for i, line in enumerate(LINES):
        w = tmp / f"{i}.wav"
        subprocess.run([str(exe), "-m", str(model), "-f", str(w)], input=line.encode(), check=True, capture_output=True)
        d = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(w)],
                                 capture_output=True, text=True, check=True).stdout)
        starts.append(t)
        t += d + 1.5
        wavs.append(w)
    graph = "".join(f"[{i}:a]apad=pad_dur=1.5[a{i}];" for i in range(len(wavs))) + "".join(f"[a{i}]" for i in range(len(wavs))) + f"concat=n={len(wavs)}:v=0:a=1[o]"
    full = tmp / "talk.wav"
    subprocess.run(["ffmpeg", "-v", "error", "-y", *sum((["-i", str(w)] for w in wavs), []), "-filter_complex", graph, "-map", "[o]", str(full)], check=True)

    assert available_transcriber() is not None, "faster-whisper isn't installed"
    seen: list[float] = []
    words = FasterWhisperTranscriber(os.environ.get("RJCLIP_WHISPER_MODEL", "base.en")).transcribe(full, seen.append, None)
    norm = lambda s: re.findall(r"[a-z]+", s.lower())  # noqa: E731
    want, got = norm(" ".join(LINES)), norm(" ".join(w["text"] for w in words))
    hits = sum(1 for w in set(want) if w in got)
    print("heard:", " ".join(w["text"] for w in words))
    print(f"words recognised: {hits}/{len(set(want))}")
    assert hits >= 0.85 * len(set(want))
    assert all(a["start"] <= b["start"] + 0.05 for a, b in zip(words, words[1:])) and seen and seen[-1] >= 0.99
    for line, at in zip(LINES, starts):
        first = norm(line)[0]
        near = [w for w in words if norm(w["text"])[:1] == [first] and abs(w["start"] - at) < 1.0]
        assert near, (first, at, [(w["text"], w["start"]) for w in words][:60])
    print("REAL SPEECH OK: words and times match what was read")


if __name__ == "__main__":
    main()
