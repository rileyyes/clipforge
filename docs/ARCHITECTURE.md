# Architecture

## Overview

```
 Browser (React UI)                       Python server (Starlette + Pydantic)
 ┌─────────────────────────┐   REST/JSON  ┌──────────────────────────────────────┐
 │ pages/   Dashboard …    │ ───────────► │ api.py        thin routes             │
 │ components/ Timeline,   │ ◄─────────── │ main.py       app, security middleware│
 │   Monitor, Inspector …  │  media/range │ projects.py   project store (JSON)    │
 │ timeline/ops.ts  ◄──────┼── editing    │ media.py      ingest, thumbs, proxies │
 │   (pure edit engine)    │   engine     │ render.py     timeline → MP4          │
 │ timeline/history.ts     │              │ jobs.py       background jobs         │
 └─────────────────────────┘              │ history.py    versions, compare       │
                                          │ ffmpeg.py     safe FFmpeg wrapper     │
                                          │ storage.py    path safety, atomic IO  │
                                          │ schema.py     project schema (v3)     │
                                          └───────────────┬──────────────────────┘
                                                          │ argument lists only
                                                    FFmpeg / FFprobe
```

**Separation of concerns:** UI ↔ API ↔ services (projects, media, render, jobs) ↔ storage. The future `analysis/` (transcription, silence, scenes) and `decisions/` (highlight scoring, duration planning) packages plug into the same job system and produce data the timeline already understands.

## Source of truth: the project document

`<workspace>/projects/<id>/project.json` (schema in `backend/app/schema.py`, mirrored in `frontend/src/timeline/types.ts`).

- **Non-destructive.** A clip is `{media_id, source_in, source_out, start, speed, volume, transform, link_id}`. Originals are never modified (stored `chmod 0400`).
- **Validated on every save**: ids, overlap per track, in/out within media duration, media kind vs track kind, output dimensions.
- **Versioned**: `schema_version` + `migrate()` chain. Newer files are refused rather than corrupted.
- **Crash-safe**: write to temp → fsync → keep previous as `.bak` → atomic rename. A corrupt main file falls back to `.bak`.
- **Two revisions**: `revision` bumps on any write (including background jobs adding thumbnails). `edit_revision` bumps only on user timeline saves and is the conflict check. That way a background job never makes the user's autosave fail.

### Clip look & animation (Phase 6, `look.py`, `rcache.py`)

- **Keyframes** are stored per property (`scale, x, y, rotation, opacity, volume`) at *source* time, like effects. The renderer turns them into FFmpeg expressions (nested `if()` pieces, linear/smoothstep/hold), so no frame is baked by Python. The editor preview uses the same maths (`timeline/keyframes.ts`), and tests check both against shared vectors.
- **Rotation / animated scale / opacity** go through a transparent canvas warped with `perspective` (corners mapped from scale, rotation and position). Upper tracks are rendered with alpha (FFV1) and laid over the base track. Plain clips keep the fast path (scale + overlay).
- **Crop** removes the edges and, on the warp path, pads back with transparency, so the visible part never moves. **Colour** is `eq` + `colortemperature` + a per-look filter chain.
- **Render cache**: each segment's key is a hash of its exact FFmpeg arguments, its source files (path, size, mtime), the keys of any intermediate inputs, and the FFmpeg version. A hit is hard-linked into the work folder. The final mix and encode always run, and the cache is LRU-evicted at 4 GB (`RJCLIP_RENDER_CACHE_MB`, 0 = off).
- **Loudness**: two-pass `loudnorm`, then, if it lands more than 0.5 LU off target (soft but peaky audio), gain into an `alimiter` at −1.5 dBFS, re-measured up to 3 times.

### Version history

`<project>/history/snapshots/<id>.json` holds a copy of the editable document (timeline, effects, captions, audio, output) plus a small summary used for the list. It never holds media. Origins:

- `manual`: "Save version"
- `auto`: at most one every 10 minutes, taken on save, and only when something changed
- `before_ai`: taken before the AI edit replaces the timeline
- `before_restore`: taken before a restore, so every restore can be undone

Automatic versions are pruned to the newest 30. Restoring bumps `edit_revision`, so another open editor gets a conflict instead of silently overwriting the restored state. Compare works on source-time coverage: for each recording it shows which ranges are used in A and B and which were cut or added, so it stays meaningful even after clips have been moved around.

### Why JSON files, not a database (yet)

Single-user and local. One document per project, always loaded whole. JSON is human-inspectable, diffable, and trivially backed up. SQLite would add migrations and an ORM without solving a current problem. It becomes worthwhile for **cross-project queries** (media library across projects, search, analytics) or **transcripts/analysis at scale** (millions of words and frames). Those will go in a per-project SQLite file alongside `project.json`. For cloud/multi-user, PostgreSQL behind the same repository interface (`ProjectStore`).

## Editing engine (frontend `timeline/ops.ts`)

Pure, immutable functions return `{timeline}` or `{error}` and never partially apply. Every UI gesture (drag, keyboard, inspector field) goes through them, so the 20 unit tests cover the real behaviour. Undo/redo stores structurally-shared snapshots. Linked clips (video + its audio) move, trim, split, delete and change speed together so sync can't break. Overlaps are rejected, never silently overwritten.

## Phases 24 and 25: the copilot and the timeline

- `frontend/src/timeline/copilot.ts` turns a request into steps by rules, and runs each step with the editor's own operations on a **copy** of the edit. `useCopilot.ts` holds the copy as a preview; the Editor draws it (`shown`) instead of the real edit and refuses other changes until it's kept or discarded. Keeping pushes one undo snapshot.
- `backend/app/senses.py` answers what the browser can't: scene changes (FFmpeg scene score), laughter (short rhythmic bursts of voiced sound), highlights and topics. Results are cached per recording. `musiclib.py` synthesizes the built-in songs into `<workspace>/music`.
- `TimelineView.tsx` redraws lanes only when the edit, zoom or a 256-pixel scroll block changes, not on every playback frame; `ClipArt.tsx` draws only the visible part of filmstrips and waveforms on canvas. `lanes.ts` packs overlapping items into rows.
- Colours in `styles.css` follow one rule: grey is the room, colour is information. New kinds of material get one variable, used in the library, the timeline and the overview.

## Phase 21 helpers

- `imageov.py`: picture overlays. `pose_at` gives the picture's place at a moment (keyframes, then the motion preset); `filter_steps` turns the same rules into FFmpeg expressions (scale on the picture's own time, overlay position in frame fractions, opacity by `geq` when keyframed). The editor mirrors them in `frontend/src/timeline/imageov.ts`; both check the same `backend/tests/data/imageov_vectors.json`.
- `multicam.py`: per-mic loudness on the main recording's clock → who's talking per 50 ms frame (each mic against its own normal level, smoothed by a 0.5 s majority vote) → shots with a hold time, a shortest shot and an optional wide camera; or switches at a pace, snapped to the quietest nearby moment. The Editor puts the switches on the edit (`frontend/src/timeline/phase21.ts`), splitting V1 and swapping each piece's file and source times by the camera's offset.
- `colorfix.py`: samples 8 small frames of a recording, measures brightness percentiles, grey-world cast and saturation, and searches the Clip → Colour sliders by rendering each candidate through the export's own colour filters.
- `frontend/src/timeline/commands.ts`: the typed commands (a fixed grammar mapped onto the normal edit operations). The optional local AI only produces such lines.

## Render pipeline (`render.py`)

1. **Plan**: every clip/gap boundary is converted to an absolute frame (`round(t·fps)`) and sample (`round(t·48000)`) index. Rounding is from absolute positions, so **drift can't accumulate**: a 300-clip edit stays within ½ frame everywhere (unit-tested).
2. **Segments**: each clip renders independently with input seeking (`-ss` before `-i`), then `fps` → scale (fit/fill) → pad/trim to its exact frame count. Audio uses `atempo` (pitch-preserving speed) → 48 kHz stereo → exact sample count. A 2-hour source is never decoded end-to-end, and no filter graph buffers frames for distant clips. Memory use is bounded.
3. **Assemble**: the base video track and each audio track are joined with the concat demuxer. Upper video tracks are overlaid at their frame offsets; a clip with a blend mode (Phase 20) is rendered on a full transparent canvas and mixed with what's under it by `blend_chain` (split → `blend` in RGB → the layer's own alpha → overlay, so the base passes through before and after it). Audio tracks get their mixer level (`volume`), solo leaves the others out, and they're mixed (`amix normalize=0`).
4. **Encode**: H.264 (working GPU encoder if any, else libx264) + AAC 192k, `+faststart`.
   - **Block rendering** (libx264, on by default; `RJCLIP_BLOCK_RENDER=0` turns it off): the final video is encoded in 20-second blocks, each with only the overlays, effects and caption lines visible in it, and cached under a key of exactly those inputs. Blocks are joined with the concat demuxer in copy mode and muxed with the AAC audio (encoded once from the mix).
   - Timestamps inside a block are **absolute timeline time**, so every time-based filter (`zoompan`'s `it`, `enable=between(t,…)`, pop-up offsets, keyframe expressions, libass) behaves exactly as in a one-pass render. zoompan restarts its output clock, so the block's start is put back after it.
   - Inputs are seeked coarsely to the keyframe before the block with timestamps kept (`-copyts -noaccurate_seek`) and trimmed to the exact frame in the graph. FFmpeg's accurate seek isn't used here: with several inputs feeding a `concat` filter it kept one frame too many.
   - Tests compare a block render with a one-pass render frame by frame (`tests/test_blocks.py`).
5. **Validate**: ffprobe + full decode. The report is saved next to the export.

Progress is real: per-step FFmpeg `out_time` against expected duration, combined with fixed stage weights (segments 50%, audio mix 10%, final encode 40%). Steps that can't be measured show a stage label and no percentage.

## Jobs (`jobs.py`)

A thread pool (default 1 worker, so long renders don't fight over 2–4 CPU cores). Job state is persisted as JSON. On restart, running jobs become `interrupted` and can be retried. Cancel kills the FFmpeg process, and partial outputs and work dirs are removed. The UI polls (0.7 s while active, 4 s idle). Polling was chosen over WebSockets for simplicity and robustness, and SSE can replace it without API changes.

## Preview (`Monitor.tsx`)

Master clock → playhead. One `<video>` shows the top visible video clip. One hidden `<audio>` per audio track gives a real multi-track mix. Elements re-seek only on > 0.25 s drift. Non-browser formats play from an H.264 proxy. Rendering always uses originals.

## Decisions & deviations

| Decision | Why |
|---|---|
| **Starlette instead of FastAPI** (for now) | The build environment couldn't install packages. FastAPI is a layer on Starlette, so routes are thin and models are already Pydantic, making the migration mechanical (Phase 7). |
| **esbuild instead of Vite** (for now) | Same reason. Vite uses esbuild internally, and `build.mjs` is ~30 lines. Adding Vite later only adds the dev server/HMR. |
| Custom timeline instead of a library | Evaluated options (e.g. `@xzdarcy/react-timeline-editor`, MIT) are generic "action" timelines without linked A/V, ripple semantics or media-aware trimming. The editing logic would live outside them anyway, and the view is ~350 lines. |
| No Tauri yet | A localhost web app already gives a desktop-like experience. Tauri adds a Rust toolchain and signing for little gain until there's an installer phase. Revisit in Phase 7. |
| No auth | Local single-user app bound to 127.0.0.1. Accounts are designed in SECURITY.md for a future cloud mode. |
| Upload copies media | Safest (no arbitrary path access). Import-by-reference needs an allow-listed folder model. |

## AI Auto Editor (`analysis.py`, `autoedit.py`, `transcription.py`)

**Analysis** (job `analyze`) streams decoded audio (16 kHz mono) and tiny grey frames (64×36 @ 4 fps) out of FFmpeg in chunks. It stores loudness and motion on a 50 ms grid plus hard-cut timestamps in `<project>/analysis/<media_id>.json`. A 2-hour file is ~144k values per signal. An optional `Transcriber` provider adds word timestamps.

**Planning** (`plan()`, pure and deterministic, ~10 ms for 10 min, < 10 s for 2 h):
1. Adaptive threshold between the noise floor (10th percentile) and speech level (90th) → sound regions. Gaps shorter than the preset's minimum silence are bridged (natural pauses stay). Regions are padded by the retained pause. With a transcript, edges are extended so no word is cut.
2. Regions are grouped into *beats*, split only at their longest pause. Beat size adapts to the target (≤ target/4, 4–45 s). A pause-less run over 45 s is split at its quietest point.
3. Features per beat → tie-aware percentile ranks → style weights → score 0–100, plus the top contributing reasons in plain words.
4. Selection: user includes → opening hook (if it fits) → highest scores that fit → setup beats before chosen ones. Chronological EDL.
5. `validate_edl` (inside media, ordered, non-overlapping, ≥ min length) before anything touches a project. `apply` recomputes the plan server-side and refuses if it differs from what the user reviewed.

The EDL becomes ordinary linked clips, so everything the Manual Editor can do applies to an AI edit. An LLM, if added later, will only ever *suggest* include/exclude/score adjustments that go through the same validation.
