"""Built-in background music (Phase 24): original tracks this file composes and plays itself.

Nothing is downloaded and nobody else's recording or melody is in here: every note comes from the
chord charts and patterns below, played by the small synthesizer in this file. That makes the music
free to use in your videos, including monetised ones, with no credit needed.

Each track is made on your computer the first time you play or use it (a few seconds) and kept in
the workspace. Tracks loop without a gap: notes and echoes that ring past the end are wrapped
around to the start.
"""
from __future__ import annotations

import subprocess
import threading
import wave
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import numpy as np

SR = 44100
VERSION = 1


# ---------------------------------------------------------------- the synthesizer
def hz(midi: float) -> float:
    return 440.0 * 2 ** ((midi - 69) / 12)


def adsr(n: int, a: float, d: float, s: float, r: float, hold: float) -> np.ndarray:
    """Envelope of ``n`` samples: attack, decay to ``s``, hold until ``hold`` seconds, release."""
    t = np.arange(n) / SR
    e = np.minimum(1.0, t / max(a, 1e-4))
    e *= s + (1 - s) * np.exp(-np.maximum(0, t - a) / max(d, 1e-4))
    return e * np.where(t < hold, 1.0, np.exp(-(t - hold) / max(r, 1e-4)))


def partials(f: float, n: int, amp: Callable[[int], float], detune: float = 0.0, seed: int = 0, bright: float = 9000) -> np.ndarray:
    """Sum of harmonics below ``bright`` (so nothing aliases)."""
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed + int(f * 10))
    out = np.zeros(n)
    k = 1
    while k * f < bright and k <= 40:
        a = amp(k)
        if a > 1e-4:
            out += a * np.sin(2 * np.pi * f * k * (1 + detune) * t + rng.uniform(0, 6.28))
        k += 1
    return out


def keys(m, dur, v, seed=0):          # soft electric piano (two-operator FM)
    n = int((dur + 1.2) * SR)
    t = np.arange(n) / SR
    f = hz(m)
    mod = np.sin(2 * np.pi * f * 2 * t) * (1.1 * v) * np.exp(-t / 0.35)
    tine = 0.12 * np.sin(2 * np.pi * f * 7 * t) * np.exp(-t / 0.06)
    return (np.sin(2 * np.pi * f * t + mod) + tine) * np.exp(-t / 1.6) * adsr(n, 0.004, 0.5, 0.7, 0.18, dur) * v


def piano(m, dur, v, seed=0):
    n = int((dur + 1.5) * SR)
    t = np.arange(n) / SR
    f = hz(m)
    out = np.zeros(n)
    for k in range(1, 14):
        fk = f * k * np.sqrt(1 + 0.0004 * k * k)
        if fk > 9000:
            break
        out += np.sin(2 * np.pi * fk * t + k) / k ** (1.5 - 0.35 * v) * np.exp(-t * (0.55 + 0.28 * k) * (f / 260) ** 0.4)
    return out * adsr(n, 0.003, 3, 0.9, 0.22, dur) * v * 0.7


def pluck(m, dur, v, seed=0):         # guitar-like string: harmonics that die from the top down
    n = int((dur + 1.0) * SR)
    t = np.arange(n) / SR
    f = hz(m)
    out = np.zeros(n)
    for k in range(1, 22):
        if f * k > 8500:
            break
        a = abs(np.sin(np.pi * k * 0.19)) / k ** 0.9
        out += a * np.sin(2 * np.pi * f * k * t * (1 + 0.00005 * k * k)) * np.exp(-t * (1.6 + 0.55 * k))
    return out * adsr(n, 0.002, 2, 0.95, 0.12, max(dur, 0.35)) * v


def pizz(m, dur, v, seed=0):
    n = int(0.55 * SR)
    t = np.arange(n) / SR
    f = hz(m)
    return sum(np.sin(2 * np.pi * f * k * t) / k ** 1.4 * np.exp(-t * (9 + 5 * k)) for k in range(1, 9)) * adsr(n, 0.002, 1, 1, 0.05, 0.5) * v


def pad(m, dur, v, seed=0):
    n = int((dur + 1.6) * SR)
    x = sum(partials(hz(m), n, lambda k: 1 / k ** 1.7, d, seed + i, 5200) for i, d in enumerate((-0.0035, 0.0, 0.0031)))
    return x * adsr(n, min(0.7, dur * 0.35), 2, 0.9, 0.6, dur) * v * 0.3


def strings(m, dur, v, seed=0):
    n = int((dur + 0.35) * SR)
    x = sum(partials(hz(m), n, lambda k: 1 / k ** 1.15, d, seed + i, 6500) for i, d in enumerate((-0.0025, 0.0022)))
    return x * adsr(n, 0.03, 0.25, 0.75, 0.1, dur) * v * 0.3


def lead(m, dur, v, seed=0):          # hollow synth lead with a late vibrato
    n = int((dur + 0.25) * SR)
    t = np.arange(n) / SR
    f = hz(m)
    ph = 2 * np.pi * f * t + 0.12 * np.sin(2 * np.pi * 5.2 * t) * np.minimum(1, np.maximum(0, t - 0.2) * 4)
    x = sum(np.sin(k * ph) / k for k in (1, 3, 5, 7) if f * k < 8000)
    return x * adsr(n, 0.012, 0.3, 0.7, 0.09, dur) * v * 0.55


def square(m, dur, v, seed=0):        # game-console square wave
    n = int((dur + 0.05) * SR)
    return partials(hz(m), n, lambda k: (1 / k if k % 2 else 0.0), 0, 1, 11000) * adsr(n, 0.002, 0.12, 0.55, 0.02, dur) * v * 0.6


def bell(m, dur, v, seed=0):
    n = int(3.5 * SR)
    t = np.arange(n) / SR
    f = hz(m)
    return sum(a * np.sin(2 * np.pi * f * r * t) * np.exp(-t * q) for a, r, q in ((1, 1, 1.3), (.5, 2.0, 2), (.3, 3.01, 3.2), (.16, 5.4, 6))) * v * 0.6


def bass(m, dur, v, seed=0):
    n = int((dur + 0.1) * SR)
    return partials(hz(m), n, lambda k: 1 / k ** 2.1, 0, 3, 1800) * adsr(n, 0.006, 0.5, 0.8, 0.05, dur) * v


def sawbass(m, dur, v, seed=0):
    n = int((dur + 0.06) * SR)
    x = partials(hz(m), n, lambda k: 1 / k ** 1.25, 0, 3, 2600) + 0.8 * partials(hz(m - 12), n, lambda k: 1 / k ** 3, 0, 4, 600)
    return np.tanh(x * 1.3) * adsr(n, 0.004, 0.16, 0.55, 0.03, dur) * v * 0.8


def _noise(n, lo, hi, seed):          # noise between two frequencies
    x = np.fft.rfft(np.random.default_rng(seed).normal(0, 1, n))
    f = np.fft.rfftfreq(n, 1 / SR)
    x *= 1 / (1 + (lo / np.maximum(f, 1)) ** 6) / (1 + (f / hi) ** 6)
    y = np.fft.irfft(x, n)
    return y / (np.abs(y).max() + 1e-9)


def kick(v=1.0, deep=1.0):
    n = int(0.42 * SR)
    t = np.arange(n) / SR
    ph = 2 * np.pi * np.cumsum(46 / deep + 120 * np.exp(-t / 0.028)) / SR
    return (np.sin(ph) * np.exp(-t / (0.13 * deep)) + 0.12 * _noise(n, 1500, 7000, 1) * np.exp(-t / 0.004)) * v


def snare(v=1.0, long=1.0):
    n = int(0.34 * long * SR)
    t = np.arange(n) / SR
    return (0.55 * np.sin(2 * np.pi * 188 * t) * np.exp(-t / 0.05) + 0.75 * _noise(n, 900, 9000, 2) * np.exp(-t / (0.075 * long))) * v


def clap(v=1.0):
    n = int(0.3 * SR)
    t = np.arange(n) / SR
    e = sum(np.where(t >= o, np.exp(-(t - o) / 0.009), 0) for o in (0, .011, .023)) * 0.6 + np.where(t > .03, np.exp(-(t - .03) / 0.075), 0)
    return _noise(n, 900, 5500, 3) * e * v * 0.8


def hat(v=1.0, open_=False):
    n = int((0.3 if open_ else 0.07) * SR)
    t = np.arange(n) / SR
    return _noise(n, 7000, 15000, 4) * np.exp(-t / (0.09 if open_ else 0.018)) * v * 0.6


def shaker(v=1.0):
    n = int(0.1 * SR)
    t = np.arange(n) / SR
    return _noise(n, 4500, 12000, 5) * np.minimum(1, t / 0.02) * np.exp(-t / 0.03) * v * 0.45


def block(v=1.0, f=880):
    n = int(0.12 * SR)
    t = np.arange(n) / SR
    return (np.sin(2 * np.pi * f * t) + 0.4 * np.sin(2 * np.pi * f * 2.6 * t)) * np.exp(-t / 0.018) * v * 0.6


def boom(v=1.0):                      # big cinematic drum
    n = int(1.6 * SR)
    t = np.arange(n) / SR
    ph = 2 * np.pi * np.cumsum(44 + 48 * np.exp(-t / 0.05)) / SR
    return (np.sin(ph) * np.exp(-t / 0.38) + 0.25 * _noise(n, 60, 700, 6) * np.exp(-t / 0.1)) * v


# ---------------------------------------------------------------- the mixing desk
class Song:
    """A loop of ``bars`` bars. Everything that rings past the end wraps to the start."""

    def __init__(self, bpm: float, bars: int, swing: float = 0.0, seed: int = 1):
        self.beat = 60 / bpm
        self.bars, self.swing = bars, swing
        self.n = int(round(bars * 4 * self.beat * SR))
        self.dry = np.zeros((self.n, 2))
        self.wet = np.zeros((self.n, 2))
        self.pumped = np.zeros((self.n, 2))
        self.kicks: list[int] = []
        self.rng = np.random.default_rng(seed)
        self.notes: dict = {}

    def at(self, beats: float) -> int:
        half = beats * 2
        if self.swing and abs(half - round(half)) < 1e-6 and int(round(half)) % 2:   # off-beat eighths lean late
            beats += self.swing / 2
        return int(round(beats * self.beat * SR))

    def put(self, x: np.ndarray, beats: float, gain: float, pan: float = 0.0, send: float = 0.0, pump: bool = False, human: float = 0.0) -> None:
        i = self.at(beats)
        if human:
            i += int(self.rng.normal(0, human) * SR)
        i %= self.n
        a = (pan + 1) * np.pi / 4
        st = np.column_stack((x * np.cos(a), x * np.sin(a))) * gain
        idx = 0
        bus = self.pumped if pump else self.dry
        while idx < len(st):                                   # wrap around the loop
            k = min(len(st) - idx, self.n - i)
            bus[i:i + k] += st[idx:idx + k]
            if send:
                self.wet[i:i + k] += st[idx:idx + k] * send
            idx, i = idx + k, 0

    def play(self, inst, midi: float, beats: float, length: float, vel: float = 0.8, gain: float = 0.2, **kw) -> None:
        key = (inst.__name__, round(midi, 2), round(length, 3), round(vel, 2))
        if key not in self.notes:
            self.notes[key] = inst(midi, length * self.beat, vel)
        self.put(self.notes[key], beats, gain, **kw)

    def drum(self, x: np.ndarray, beats: float, gain: float, is_kick: bool = False, **kw) -> None:
        if is_kick:
            self.kicks.append(self.at(beats) % self.n)
        self.put(x, beats, gain, **kw)

    def finish(self, room: float = 1.8, wet: float = 0.35, pump: float = 0.0, warmth: float = 14000) -> np.ndarray:
        # reverb: a smooth, darkening tail, applied around the loop
        m = int(room * SR)
        t = np.arange(m) / SR
        out = self.dry
        if pump and self.kicks:
            duck = np.ones(self.n)
            shape = 1 - pump * np.exp(-np.arange(int(0.32 * SR)) / (0.11 * SR))
            for k in self.kicks:
                j = (k + np.arange(len(shape))) % self.n
                duck[j] = np.minimum(duck[j], shape)
            out = out + self.pumped * duck[:, None]
        else:
            out = out + self.pumped
        rng = np.random.default_rng(9)
        for ch in range(2):
            ir = np.zeros(self.n)
            tail = rng.normal(0, 1, m) * np.exp(-t * 6.9 / room)
            spec = np.fft.rfft(tail)
            f = np.fft.rfftfreq(m, 1 / SR)
            tail = np.fft.irfft(spec / (1 + (f / 4200) ** 2) / (1 + (160 / np.maximum(f, 1)) ** 4), m)
            ir[:min(m, self.n)] = (tail / np.sqrt((tail ** 2).sum()))[:self.n]
            ir = np.roll(ir, int(0.018 * SR))
            out[:, ch] = out[:, ch] + wet * np.fft.irfft(np.fft.rfft(self.wet[:, ch]) * np.fft.rfft(ir), self.n)
        for ch in range(2):                                    # rumble out, highs softened, no clicks at the loop
            sp = np.fft.rfft(out[:, ch])
            f = np.fft.rfftfreq(self.n, 1 / SR)
            low = 0.6 + 0.4 / (1 + (170 / np.maximum(f, 1)) ** 2)          # less boom, so it sits under a voice
            high = 1 + 0.9 / (1 + (2600 / np.maximum(f, 1)) ** 2)          # a little air
            out[:, ch] = np.fft.irfft(sp * low * high / (1 + (28 / np.maximum(f, 1)) ** 4) / (1 + (f / warmth) ** 4), self.n)
        rms = float(np.sqrt((out ** 2).mean()))
        out = out * (0.125 / max(rms, 1e-6))                   # every track about equally loud (-18 dBFS)
        out = np.tanh(out * 1.05) / 1.05                       # rounds off peaks instead of clipping
        peak = float(np.abs(out).max())
        return out * min(1.0, 0.89 / peak)


NAMES = {"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}
SHAPES = {"": (0, 4, 7), "m": (0, 3, 7), "maj7": (0, 4, 7, 11), "m7": (0, 3, 7, 10), "7": (0, 4, 7, 10), "m9": (0, 3, 7, 10, 14), "maj9": (0, 4, 7, 11, 14),
          "sus2": (0, 2, 7), "sus4": (0, 5, 7), "add9": (0, 4, 7, 14), "6": (0, 4, 7, 9), "dim": (0, 3, 6), "5": (0, 7)}


def chord(name: str, base: int = 48) -> tuple[int, list[int]]:
    """"F#m7" -> (root midi, notes)."""
    root = name[:2] if name[1:2] in ("#", "b") else name[:1]
    r = base + NAMES[root]
    return r, [r + i for i in SHAPES[name[len(root):]]]


def voiced(name: str, around: int = 60) -> list[int]:
    """The chord's notes moved close to ``around``, so chords flow into each other."""
    _, ns = chord(name)
    return sorted(around + ((n - around + 6) % 12) - 6 for n in ns)


def melody(song: Song, scale: list[int], bars: int, density: float, lo: int, hi: int, chords: list[str]) -> list[tuple[float, int, float]]:
    """A tune built like one: a two-bar idea, repeated, answered, and brought home. Strong beats
    land on chord notes. (Our own dice: no existing melody is used.)"""
    r = song.rng
    pool = [n for n in range(lo, hi + 1) if n % 12 in scale]
    def idea():
        out, pos, i = [], 0.0, int(r.integers(len(pool) // 3, 2 * len(pool) // 3))
        while pos < 8:
            ln = float(r.choice([0.5, 1.0, 1.5, 2.0], p=[0.4, 0.35, 0.15, 0.1]))
            if r.random() < density:
                out.append((pos, i, ln))
            i = int(np.clip(i + r.choice([-2, -1, -1, 0, 1, 1, 2, 3]), 0, len(pool) - 1))
            pos += ln
        return out
    a, b = idea(), idea()
    notes = []
    for block, part in enumerate([a, a, b, a] * ((bars + 7) // 8)):
        start = block * 8
        if start >= bars * 4:
            break
        for pos, i, ln in part:
            m = pool[i]
            if pos % 2 == 0:
                tones = {x % 12 for x in chord(chords[int((start + pos) // 4) % len(chords)])[1]}
                m = min((n for n in pool if n % 12 in tones), key=lambda n: abs(n - m), default=m)
            notes.append((start + pos, m, ln))
    return notes


MAJOR, MINOR = [0, 2, 4, 5, 7, 9, 11], [0, 2, 3, 5, 7, 8, 10]
def key(root: str, mode: list[int]) -> list[int]: return [(NAMES[root] + i) % 12 for i in mode]
def penta(root: str, minor: bool) -> list[int]: return [(NAMES[root] + i) % 12 for i in ((0, 3, 5, 7, 10) if minor else (0, 2, 4, 7, 9))]


# ---------------------------------------------------------------- the tracks
def late_shift() -> np.ndarray:                                 # lo-fi
    s = Song(78, 24, swing=0.28, seed=11)
    ch = ["Em9", "A7", "Dmaj9", "Bm7"]
    for b in range(s.bars):
        t, c = b * 4, ch[b % 4]
        root, _ = chord(c, 36)
        for i, n in enumerate(voiced(c, 62)):
            s.play(keys, n, t + 0.02 * i, 2.4, 0.62, 0.15, pan=-0.3 + 0.15 * i, send=0.3, human=0.006)
            if b % 2:
                s.play(keys, n, t + 2.5, 1.2, 0.45, 0.12, pan=-0.3 + 0.15 * i, send=0.3, human=0.006)
        s.play(bass, root, t, 1.6, 0.9, 0.34)
        s.play(bass, root + (7 if b % 2 else 0), t + 2.5, 1.0, 0.75, 0.3)
        if b >= 4:
            for q in (0, 2.5):
                s.drum(kick(0.9, 1.1), t + q, 0.42, True)
            for q in (1, 3):
                s.drum(snare(0.6), t + q, 0.26, send=0.2, human=0.004)
            for e in range(8):
                s.drum(hat(0.5 if e % 2 else 0.8), t + e / 2, 0.1, pan=0.25, human=0.005)
    for pos, m, ln in melody(s, penta("D", False), 16, 0.62, 66, 81, ch):
        s.play(bell if pos % 16 > 8 else keys, m, 32 + pos, ln, 0.5, 0.11, pan=0.2, send=0.5, human=0.008)
    s.put(_noise(s.n, 1200, 7000, 8) * (0.6 + 0.4 * np.sin(np.arange(s.n) * 2 * np.pi * 8 / s.n)), 0, 0.006)
    return s.finish(1.6, 0.4, warmth=10000)


def front_row() -> np.ndarray:                                  # upbeat pop
    s = Song(118, 32, seed=21)
    ch = ["C", "G", "Am7", "F"]
    for b in range(s.bars):
        t, c = b * 4, ch[b % 4]
        root, _ = chord(c, 36)
        full = 8 <= b < 16 or b >= 20
        v = voiced(c, 67)
        for e, k in enumerate((0, 1, 2, 1, 0, 2, 1, 2)):
            s.play(pluck, v[k % len(v)] + (12 if e in (3, 7) else 0), t + e / 2, 0.45, 0.8, 0.22, pan=(-1) ** e * 0.35, send=0.25, pump=True)
        for n in voiced(c, 60):
            s.play(pad, n, t, 4, 0.7, 0.13 if full else 0.08, send=0.3, pump=True)
        for q in ((0, 1.5, 2, 3.5) if full else (0, 2)):
            s.play(bass, root, t + q, 0.5, 0.9, 0.34, pump=True)
        if b >= 4:
            for q in range(4):
                s.drum(kick(), t + q, 0.42, True)
            for q in (1, 3):
                s.drum(clap(), t + q, 0.3, send=0.25)
        for e in range(8):
            s.drum(hat(0.9 if e % 2 else 0.45, open_=full and e % 2 == 1 and e % 4 == 3), t + e / 2, 0.1, pan=0.2)
    for start in (32, 80):
        for pos, m, ln in melody(s, penta("C", False), 8, 0.8, 72, 88, ch):
            s.play(lead, m, start + pos, ln * 0.9, 0.7, 0.1, pan=0.1, send=0.35)
    return s.finish(1.3, 0.3, pump=0.45)


def long_shadow() -> np.ndarray:                                # suspense
    s = Song(72, 16, seed=31)
    ch = ["Am", "F", "Dm", "E7"]
    for b in range(s.bars):
        t, c = b * 4, ch[(b // 2) % 4]
        root, _ = chord(c, 36)
        if b % 2 == 0:
            for n in voiced(c, 57):
                s.play(pad, n, t, 8, 0.8, 0.17, send=0.6, pan=0.3 if n % 2 else -0.3)
            s.play(pad, root - 0, t, 8, 0.9, 0.2, send=0.2)
        for e in range(8):                                      # a heartbeat that never quite relaxes
            s.play(bass, 33 + (0 if e != 6 else 1), t + e / 2, 0.22, 0.6 + 0.3 * (e % 4 == 0), 0.2)
        if b % 4 in (0, 2):
            s.drum(boom(0.8), t, 0.3, send=0.5)
        if b % 4 == 3:
            s.play(strings, 76, t + 2, 1.9, 0.5, 0.09, send=0.8, pan=0.4)
            s.play(strings, 77, t + 2, 1.9, 0.5, 0.09, send=0.8, pan=-0.4)
    for pos, m, ln in melody(s, key("A", MINOR), 16, 0.34, 69, 84, [c for c in ch for _ in range(2)]):
        s.play(piano, m, pos, max(1.5, ln), 0.5, 0.17, send=0.8, pan=0.15)
    return s.finish(3.6, 0.6, warmth=9000)


def summit() -> np.ndarray:                                     # epic
    s = Song(92, 24, seed=41)
    ch = ["Dm", "Bb", "F", "C"]
    for b in range(s.bars):
        t, c = b * 4, ch[b % 4]
        root, _ = chord(c, 36)
        big = b >= 8
        v = voiced(c, 62)
        for e in range(16):
            s.play(strings, v[(0, 1, 2, 1)[e % 4]] + (12 if big and e % 8 == 4 else 0), t + e / 4, 0.2, 0.55 + 0.35 * (e % 4 == 0), 0.15, pan=-0.35, send=0.3)
        for n in voiced(c, 55):
            s.play(pad, n, t, 4, 0.9, 0.14 if big else 0.08, send=0.5, pan=0.3)
        s.play(strings, root, t, 3.9, 0.9, 0.26, send=0.2)
        if big:
            s.play(strings, root + 12, t, 3.9, 0.9, 0.18, pan=0.25, send=0.3)
            for q, g in ((0, 1), (1.5, 0.6), (2, 0.8), (3, 0.6), (3.5, 0.75)):
                s.drum(boom(g), t + q, 0.33, send=0.35)
        elif b >= 4:
            s.drum(boom(0.7), t, 0.3, send=0.4)
    for pos, m, ln in melody(s, key("D", MINOR), 16, 0.8, 65, 81, ch):
        for d, g in ((0, 0.15), (12, 0.07)):
            s.play(strings, m + d, 32 + pos, max(1.0, ln), 0.8, g, send=0.5, pan=0.1)
    return s.finish(2.8, 0.5)


def banana_peel() -> np.ndarray:                                # cheeky comedy
    s = Song(124, 32, swing=0.3, seed=51)
    ch = ["C", "A7", "Dm", "G7"]
    for b in range(s.bars):
        t, c = b * 4, ch[b % 4]
        root, _ = chord(c, 48)
        v = voiced(c, 64)
        for q in (0, 2):
            s.play(pizz, root - (12 if q == 0 else 5), t + q, 0.4, 0.95, 0.5)
        for q in (1, 3):
            for n in v:
                s.play(pizz, n, t + q, 0.3, 0.7, 0.2, pan=-0.3, send=0.2)
        s.drum(block(0.7, 880), t + 1.5, 0.16, pan=0.45)
        s.drum(block(0.6, 660), t + 3.5, 0.16, pan=0.45)
        if b >= 8:
            for e in range(8):
                s.drum(shaker(0.8 if e % 2 else 0.5), t + e / 2, 0.16, pan=0.2)
            for q in (1, 3):
                s.drum(clap(0.5), t + q, 0.12, send=0.2)
    for start, inst in ((0, pizz), (64, bell)):
        for pos, m, ln in melody(s, key("C", MAJOR), 16, 0.82, 70, 86, ch):
            s.play(inst, m, start + pos, ln * 0.5, 0.8, 0.27 if inst is pizz else 0.1, pan=0.2, send=0.25)
    return s.finish(0.9, 0.25)


def open_road() -> np.ndarray:                                  # warm acoustic
    s = Song(102, 24, seed=61)
    ch = ["G", "Dsus4", "Em7", "Cadd9"]
    for b in range(s.bars):
        t, c = b * 4, ch[b % 4]
        root, _ = chord(c, 40)
        v = voiced(c, 62)
        for e, k in enumerate((0, 2, 1, 2, 0, 2, 1, 2)):
            s.play(pluck, v[k % len(v)], t + e / 2, 1.0, 0.7 + 0.2 * (e % 4 == 0), 0.24, pan=-0.35, send=0.25, human=0.005)
            if b >= 8:
                s.play(pluck, v[(k + 1) % len(v)] + 12, t + e / 2, 0.8, 0.5, 0.12, pan=0.4, send=0.3, human=0.008)
        for i, n in enumerate(v):
            s.play(pluck, n - 12, t + 0.018 * i, 2, 0.6, 0.14, pan=0.2, send=0.2)
        s.play(bass, root, t, 1.8, 0.8, 0.28)
        s.play(bass, root, t + 2.5, 1.2, 0.7, 0.24)
        if b >= 4:
            for e in range(8):
                s.drum(shaker(0.9 if e % 2 == 0 else 0.55), t + e / 2, 0.2, pan=0.3, human=0.004)
            s.drum(kick(0.8), t, 0.3, True)
            s.drum(kick(0.7), t + 2.5, 0.26, True)
            for q in (1, 3):
                s.drum(clap(0.55), t + q, 0.15, send=0.35)
    for pos, m, ln in melody(s, penta("G", False), 16, 0.6, 71, 86, ch):
        s.play(piano, m, 32 + pos, ln, 0.6, 0.17, send=0.4, pan=0.1)
    return s.finish(1.7, 0.32)


def night_drive() -> np.ndarray:                                # synthwave
    s = Song(100, 24, seed=71)
    ch = ["Am", "F", "C", "G"]
    for b in range(s.bars):
        t, c = b * 4, ch[b % 4]
        root, _ = chord(c, 36)
        for e in range(8):
            s.play(sawbass, root + (12 if e % 4 == 3 else 0), t + e / 2, 0.4, 0.9, 0.24, pump=True)
        for n in voiced(c, 62):
            s.play(pad, n, t, 4, 0.9, 0.17, send=0.5, pump=True, pan=0.25 if n % 2 else -0.25)
        if b >= 4:
            v = voiced(c, 72)
            for e in range(16):
                s.play(square, v[e % len(v)] + (12 if e % 8 >= 6 else 0), t + e / 4, 0.18, 0.5, 0.07, pan=0.45 * (-1) ** e, send=0.5)
            for q in (0, 2):
                s.drum(kick(1, 1.1), t + q, 0.46, True)
            for q in (1, 3):
                s.drum(snare(0.9, 1.7), t + q, 0.28, send=0.7)
            for e in range(8):
                s.drum(hat(0.7), t + e / 2, 0.09, pan=0.2)
    for pos, m, ln in melody(s, penta("A", True), 16, 0.66, 69, 86, ch):
        s.play(lead, m, 32 + pos, ln, 0.75, 0.11, send=0.6)
    return s.finish(2.4, 0.42, pump=0.4)


def soft_focus() -> np.ndarray:                                 # calm ambient
    s = Song(60, 16, seed=81)
    ch = ["Cmaj9", "Am9", "Fmaj9", "G6"]
    for b in range(s.bars):
        t, c = b * 4, ch[(b // 2) % 4]
        if b % 2 == 0:
            for i, n in enumerate(voiced(c, 60)):
                s.play(pad, n, t, 8, 0.8, 0.16, send=0.7, pan=-0.5 + i * 0.25)
            s.play(pad, chord(c, 36)[0], t, 8, 0.8, 0.2)
        v = voiced(c, 72)
        for q in (0.5, 1.75, 3):
            if s.rng.random() < 0.75:
                s.play(bell, v[int(s.rng.integers(len(v)))] + int(s.rng.choice([0, 0, 12])), t + q, 2, 0.4, 0.08, send=0.9, pan=float(s.rng.uniform(-0.6, 0.6)))
    for pos, m, ln in melody(s, penta("C", False), 16, 0.3, 67, 79, [c for c in ch for _ in range(2)]):
        s.play(piano, m, pos, max(2.0, ln), 0.42, 0.13, send=0.9)
    return s.finish(4.2, 0.65, warmth=10000)


def level_up() -> np.ndarray:                                   # high-energy gaming
    s = Song(140, 32, seed=91)
    ch = ["Em", "C", "G", "D"]
    for b in range(s.bars):
        t, c = b * 4, ch[b % 4]
        root, _ = chord(c, 28)
        drop = 8 <= b < 16 or b >= 20
        for e in range(16):
            if e % 4:
                s.play(sawbass, root + 12, t + e / 4, 0.2, 0.9, 0.24 if drop else 0.12, pump=True)
        v = voiced(c, 76)
        for e in range(16):
            s.play(square, v[(0, 2, 1, 2, 0, 1, 2, 1)[e % 8] % len(v)] + (12 if e % 16 == 14 else 0), t + e / 4, 0.16, 0.6, 0.085, pan=0.4 * (-1) ** e, send=0.3, pump=True)
        for n in voiced(c, 64):
            s.play(strings, n, t, 3.8, 0.8, 0.13 if drop else 0.07, send=0.3, pump=True)
        if b >= 4 and b % 8 != 7 or drop:
            for q in range(4):
                s.drum(kick(1.0, 0.95), t + q, 0.5, True)
        for q in (1, 3):
            s.drum(clap(), t + q, 0.28, send=0.2)
        for e in range(4):
            s.drum(hat(0.9, True), t + e + 0.5, 0.11, pan=0.2)
        if b % 8 == 7:
            for e in range(16):
                s.drum(snare(0.3 + 0.04 * e), t + e / 4, 0.2)
    for start in (32, 80):
        for pos, m, ln in melody(s, penta("E", True), 8, 0.88, 71, 88, ch):
            s.play(lead, m, start + pos, ln * 0.85, 0.85, 0.13, send=0.3)
    return s.finish(1.2, 0.28, pump=0.6)


def side_quest() -> np.ndarray:                                 # retro adventure
    s = Song(132, 32, seed=101)
    ch = ["F", "C", "Dm", "Bb", "F", "C", "Bb", "C"]
    for b in range(s.bars):
        t, c = b * 4, ch[b % 8]
        root, _ = chord(c, 41)
        for e in range(8):
            s.play(square, root + (7 if e % 4 == 2 else 0) - 12 * (e % 8 == 0), t + e / 2, 0.35, 0.8, 0.17)
        v = voiced(c, 65)
        for e in range(12):
            s.play(square, v[e % len(v)], t + e / 3, 0.2, 0.5, 0.07, pan=-0.4, send=0.15)
        if b >= 2:
            for e in range(8):
                s.drum(hat(0.9 if e % 2 == 0 else 0.5), t + e / 2, 0.1, pan=0.3)
            s.drum(kick(0.9, 0.8), t, 0.32, True)
            s.drum(kick(0.8, 0.8), t + 2, 0.32, True)
            for q in (1, 3):
                s.drum(snare(0.7, 0.7), t + q, 0.2)
    for start in (0, 64):
        for pos, m, ln in melody(s, key("F", MAJOR), 16, 0.86, 70, 86, ch):
            s.play(square, m, start + pos, ln * 0.85, 0.8, 0.13, pan=0.12, send=0.25)
            if start:
                s.play(bell, m, start + pos, ln, 0.4, 0.05, pan=0.3, send=0.4)
    return s.finish(0.8, 0.2)


@dataclass
class Track:
    id: str
    name: str
    mood: str
    good_for: str
    bpm: int
    bars: int
    energy: float                     # 0 calm .. 1 intense
    make: Callable[[], np.ndarray] = field(repr=False)

    @property
    def duration(self) -> float:
        return round(self.bars * 4 * 60 / self.bpm, 2)


TRACKS = [
    Track("late-shift", "Late Shift", "Chill", "talking, stories, study-style lo-fi", 78, 24, 0.25, late_shift),
    Track("soft-focus", "Soft Focus", "Calm", "slow, thoughtful moments", 60, 16, 0.08, soft_focus),
    Track("open-road", "Open Road", "Warm", "vlogs, travel, how-to", 102, 24, 0.45, open_road),
    Track("front-row", "Front Row", "Upbeat", "montages, intros, good news", 118, 32, 0.7, front_row),
    Track("banana-peel", "Banana Peel", "Funny", "fails, pranks, silly bits", 124, 32, 0.5, banana_peel),
    Track("side-quest", "Side Quest", "Retro", "gaming, lists, level recaps", 132, 32, 0.62, side_quest),
    Track("level-up", "Level Up", "Hype", "fast gameplay, big wins", 140, 32, 1.0, level_up),
    Track("night-drive", "Night Drive", "Cool", "tech, cars, night scenes", 100, 24, 0.65, night_drive),
    Track("summit", "Summit", "Epic", "boss fights, reveals, trailers", 92, 24, 0.85, summit),
    Track("long-shadow", "Long Shadow", "Tense", "horror, mystery, build-ups", 72, 16, 0.35, long_shadow),
]
BY_ID = {t.id: t for t in TRACKS}
_locks: dict[str, threading.Lock] = {t.id: threading.Lock() for t in TRACKS}


def listing(workspace: Path) -> list[dict]:
    return [{"id": t.id, "name": t.name, "mood": t.mood, "good_for": t.good_for, "bpm": t.bpm, "energy": t.energy,
             "duration": t.duration, "ready": _path(workspace, t.id).is_file()} for t in TRACKS]


def _path(workspace: Path, tid: str) -> Path:
    return workspace / "music" / f"{tid}.v{VERSION}.flac"


def get(workspace: Path, ffmpeg_bin: str, tid: str) -> Path:
    """The track as a FLAC file, made on first use."""
    t = BY_ID[tid]
    dest = _path(workspace, tid)
    with _locks[tid]:
        if dest.is_file():
            return dest
        dest.parent.mkdir(parents=True, exist_ok=True)
        x = t.make()
        wav, tmp = dest.with_suffix(".partial.wav"), dest.with_suffix(".partial.flac")
        with wave.open(str(wav), "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(SR)
            dither = np.random.default_rng(0).uniform(-0.5, 0.5, x.shape)
            w.writeframes(np.clip(np.round(x * 32767 + dither), -32768, 32767).astype("<i2").tobytes())
        try:
            r = subprocess.run([ffmpeg_bin, "-hide_banner", "-nostdin", "-v", "error", "-y", "-i", str(wav), "-c:a", "flac",
                                "-metadata", f"title={t.name}", "-metadata", "artist=RJClip (built in)", str(tmp)], capture_output=True, text=True, timeout=120)
            if r.returncode != 0:
                raise RuntimeError("Couldn't save the music: " + r.stderr[-300:])
            from .storage import replace_retry
            replace_retry(tmp, dest)
        finally:
            wav.unlink(missing_ok=True)
            tmp.unlink(missing_ok=True)
        return dest
