# API reference

Base URL `http://127.0.0.1:8765`. JSON in/out. Every non-GET request must send header **`X-RJClip: 1`**. Errors are `{"error": "message"}` with a meaningful status (400, 403, 404, 409, 413, 415, 422, 507).

## System
| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | liveness |
| GET | `/api/system` | FFmpeg version, chosen H.264 encoder, workspace, storage, limits |
| POST | `/api/maintenance/cleanup` | remove stale work dirs and partial files → `{freed_bytes}` |

## Projects
| Method | Path | Body | Description |
|---|---|---|---|
| GET | `/api/projects` | | summaries, newest first |
| POST | `/api/projects` | `{name}` | create (with V1, V2, A1, A2) |
| GET | `/api/projects/{pid}` | | full project + `missing_media` |
| PUT | `/api/projects/{pid}/timeline` | `{base_edit_revision, timeline, output}` | validated save; **409** if `base_edit_revision` is stale |
| POST | `/api/projects/{pid}/rename` | `{name}` | |
| POST | `/api/projects/{pid}/duplicate` | | copies media + timeline |
| DELETE | `/api/projects/{pid}` | | 409 while jobs are running |

## Media
| Method | Path | Description |
|---|---|---|
| POST | `/api/projects/{pid}/media?filename=x.mp4` | raw file body (streamed). → `201 {media, job_id}` or `200 {media, duplicate: true}`. 413 too large, 415 unsupported or unreadable. |
| GET | `/api/projects/{pid}/media/{mid}/stream` | the original, or its proxy when the browser can't play the original. Supports HTTP Range. |
| POST | `/api/projects/{pid}/media/{mid}/previews` | `{proxy}`: rebuilds the thumbnail and detailed waveform, plus a 540p proxy if asked → job (202) |
| GET | `/api/projects/{pid}/media/{mid}/stream?proxy=1` | streams the proxy instead of the original when one exists |
| GET | `/api/projects/{pid}/media/{mid}/thumbnail` | JPEG |
| GET | `/api/projects/{pid}/media/{mid}/waveform` | `{peaks_per_second: 100, peaks: [0..255]}` (20 for media imported before Phase 6) |
| DELETE | `/api/projects/{pid}/media/{mid}` | 409 if used on the timeline |
| POST | `/api/projects/{pid}/words/fix` | `{media_id, start, text}`: fix a misheard transcript word (text only; found by its start time, ±2 ms). 404 if no word there, 409 while that project is transcribing, 422 for empty/multi-line/over 60 characters → `{word: {text, start, end, old}}` |
| POST | `/api/projects/{pid}/media/{mid}/relink?filename=x.mp4` | raw file body: replaces a **missing** original, keeping the media id (409 if it isn't missing). 422 if the file lacks the picture/sound the edit uses, is shorter than the edit needs, or is already another media item. → `{media, job_id, same_file, note}`; a different file (other SHA-256) drops that media's analysis, transcript, beats and matte |

## Exports
| Method | Path | Body | Description |
|---|---|---|---|
| POST | `/api/projects/{pid}/exports` | `{filename, quality: draft\|standard\|high, output?, encoder?: auto\|libx264}` | starts a render job → 202 job |
| GET | `/api/projects/{pid}/exports` | | files + validation reports |
| GET | `/api/projects/{pid}/exports/{name}` | | download (`?inline=1` to stream) |
| POST | `/api/projects/{pid}/exports/{name}/validate` | | re-run validation |
| DELETE | `/api/projects/{pid}/exports/{name}` | | |

## AI Auto Editor
| Method | Path | Body | Description |
|---|---|---|---|
| GET | `/api/projects/{pid}/autoedit` | | per-media analysis status, installed transcriber |
| POST | `/api/projects/{pid}/autoedit/analyze` | `{media_id, transcribe?}` | starts (or returns the running) analysis job |
| POST | `/api/projects/{pid}/autoedit/plan` | `{media_id, settings}` | → plan: durations, warnings, `beats` (score, reasons, selected, why), `segments` (EDL). 409 if not analysed. |
| POST | `/api/projects/{pid}/autoedit/apply` | `{media_id, settings, expected_output}` | recomputes the plan server-side (client EDLs are never trusted), refuses with 409 if it differs from what was reviewed, saves the current edit as a "Before AI edit" version, writes linked V1/A1 clips. Optional `extras` (below) run the finishing touches; the response's `extras[]` lists `{step, ok, detail}` for each one |

`extras` (all optional): `censor` (bool), `censor_sound` (`beep`/`boing`/`scratch`/`honk`/`quack`/`mute`), `fun` (`off`/`minimal`/`balanced`/`chaotic`), `captions` (bool), `audio_polish` (bool: −14 LUFS + voice enhance). Bleeps and captions need a transcript and are reported as skipped without one.

`settings`: `target_mode` (`original`/`duration`/`percent`), `target_seconds`, `target_percent`, `style` (`balanced`/`excitement`/`information`/`reactions`/`action`/`humor`/`story`), `silence` (`off`/`conservative`/`balanced`/`aggressive`), `keep_opening`, `context`, `include[]`, `exclude[]` (beat ids).

## My library (your own sounds & images)
Shared by all projects; stored under `<workspace>/library`.

| Method | Path | Description |
|---|---|---|
| GET | `/api/library` | `{sounds: [...], images: [...]}` (`id, name, source: recorded/imported, duration / width, height`) |
| POST | `/api/library/sounds?name=&recorded=1` | raw audio/video bytes (≤ 50 MB). Decoded with FFmpeg, silence trimmed, levelled to −1 dBFS, ≤ 30 s → 201 |
| POST | `/api/library/images?name=` | raw PNG/JPEG/WebP/GIF (≤ 15 MB), re-encoded to PNG, ≤ 2000 px → 201 |
| GET | `/api/library/{sounds|images}/{id}` | the WAV / PNG |
| PUT | `/api/library/{sounds|images}/{id}` | `{name}` rename |
| DELETE | `/api/library/{sounds|images}/{id}` | 204. Projects that used it keep their copy |
| POST | `/api/projects/{pid}/fx/library` | `{kind: sound|image, id}` copies the item into the project so effects can use it (safe to repeat) |
| GET | `/api/projects/{pid}/fx/sounds/{id}` | a project's copy of a sound |

Effects use a library sound with `sound: "custom", sound_asset: <id>`. Censor suggestions (`fx/censor/suggest`) and the Auto Editor's `extras` accept the same pair (`sound` / `censor_sound` + `sound_asset` / `censor_sound_asset`).

## Machine-readable spec
`GET /api/openapi.json` (OpenAPI 3.1) and `GET /api/docs` (readable page) are generated from the live routes, including request-body schemas.

## Version history (Phase 5)
| Method | Path | Description |
|---|---|---|
| GET | `/api/projects/{pid}/history` | versions, newest first (`id, label, origin, created_at, duration, clips, effects, media_names`). `origin`: `manual`, `auto`, `before_ai`, `before_restore` |
| POST | `/api/projects/{pid}/history` | `{label}` saves the current edit as a named version (201) |
| PUT | `/api/projects/{pid}/history/{sid}` | `{label}` renames a version |
| DELETE | `/api/projects/{pid}/history/{sid}` | deletes a version (204) |
| POST | `/api/projects/{pid}/history/{sid}/restore` | saves the current edit as "Before restoring …", then restores timeline, effects, captions, audio and output, and bumps `edit_revision` (open editors get a 409 on their next save). 409 if the version uses media that was since removed |
| GET | `/api/projects/{pid}/history/compare?a=&b=` | `a`/`b` are a version id or `current`. Returns per-source kept ranges and the ranges `removed`/`added`, stats, effect changes by kind, changed settings, and `identical` |

Saving the timeline also takes an automatic checkpoint, at most every 10 minutes and only when something changed. The newest 30 automatic versions are kept; manual versions are kept until deleted (maximum 200).

## Effects & captions (Phase 4)
| Method | Path | Description |
|---|---|---|
| GET | `/api/projects/{pid}/fx/status` | transcriber installed?, transcript coverage of the edit, font |
| POST | `/api/projects/{pid}/transcribe` | `{media_ids?}` → transcription job (409 + install help if not installed) |
| GET | `/api/projects/{pid}/transcript` | words surviving in the final edit (timeline times) |
| POST | `/api/projects/{pid}/fx/censor/suggest` | `{sound, level, custom[], allow[], padding}` → bleep effects (not saved) |
| POST | `/api/projects/{pid}/fx/fun/suggest` | `{intensity}` → zoom/shake/text/sfx effects (not saved) |
| GET | `/api/projects/{pid}/captions.srt` | SRT of the final edit (censored words masked) |
| GET/POST | `/api/projects/{pid}/fx/images`, GET `/fx/images/{id}` | your pop-up images |
| GET | `/api/sounds/{name}.wav` | preview a synthesised sound |

Effects, caption and audio settings are saved with `PUT /timeline` (`effects`, `captions`, `audio`). Project schema v3 (clips: `transition_in`, `fade_in`, `fade_out`; audio tracks: `role`). Older projects migrate automatically. Schema v6 (Phase 12) adds `timeline.markers: [{id, t, label, color}]` (max 500); `POST /publish/suggest` takes `chapters: "auto" | "markers"` to build chapters from them (409 if there are none). Schema v9 (Phase 20) adds audio tracks' `volume` (0–2, default 1) and `solo`, `audio.fx_volume` (0–2, the level of all sound effects and bleeps) and clips' `blend` (`normal`, `screen`, `multiply`, `overlay`, `lighten`, `darken`, `addition`, `difference`, `softlight`; used on video tracks above the base one).

## Phase 24: copilot, scenes, music library
| Method | Path | Body | Description |
|---|---|---|---|
| POST | `/api/projects/{pid}/copilot/scan` | `{want: ["scenes"\|"sound"\|"laughs"]}` | job `copilot_scan`: watches / listens to the recordings on the timeline once and keeps the answers |
| GET, POST | `/api/projects/{pid}/scenes` | POST: `{timeline}` (an unsaved edit) | `{scenes: [{t, clip_id, track_id}], unscanned: [media ids]}`; only for recordings already scanned |
| POST | `/api/projects/{pid}/highlights` | `{target (s), kind: "exciting"\|"funny"\|"topic", query?, timeline?}` | `{moments: [{start, end, score, why}], note}` |
| GET | `/api/projects/{pid}/topics`, `/laughs` | | what the talk is about (needs a transcript); where laughing was heard |
| GET | `/api/projects/{pid}/media/{mid}/filmstrip` (`.jpg`) | | `{interval, count, cols, w, h}` and the sheet of small pictures the timeline draws |
| GET | `/api/music`, `/api/music/{id}.flac` | | the built-in songs; the first request for one makes it |
| POST | `/api/projects/{pid}/music/use` | `{id}` | puts a built-in song into the project's media |
| POST | `/api/projects/{pid}/thumbnails/look` | see `openapi.json` | measurements behind the thumbnail design check |

Schema v12: keyframes' `ease` can be `curve` with `curve: [x1, y1, x2, y2]`; `timeline.overlays` items gain `rotation` (also keyframable), `animate`, `sound` and `sound_volume`. The copilot's edits are ordinary timeline saves: the server never edits on its own.

## Phase 23: pictures that move

Schema v11 adds `timeline.overlays`: a list of pictures over the video, each `{id, asset (a picture in the project's fx folder), label, start, duration (0.1–3600 s), x, y (centre, fractions of the frame), size (width, fraction of the frame), opacity, preset (none, shake, zoom, slide_left, slide_right, slide_up, slide_down, bounce, kenburns), strength (0–1), keyframes: {x|y|scale|opacity: [{t, v, ease}]}}`. Keyframe times count from the picture's start; `scale` is a multiplier of `size`. Up to 200 pictures and 64 keyframes per property. Pictures are placed and keyframed in the editor (Text tab → Pictures over the video); the export draws them after the pop-up images.

## Phase 21: multicam, auto colour, typed commands
| Method | Path | Body | Description |
|---|---|---|---|
| POST | `/api/projects/{pid}/multicam` | `{angles: [{media_id, mic_media_id?, offset?, mic_offset?}] (2–4, [0] = main), mode: "speaker"\|"pace", wide?, min_shot, pace}` | job `multicam`: lines every camera/mic up with the main recording by sound (an `offset` skips that) and returns `{angles (with offset, confidence), switches: [{t, angle}], share}`. 409 when a camera without sound would need lining up, or (speaker mode) fewer than two cameras/mics have sound |
| POST | `/api/projects/{pid}/color/auto` | `{media_ids, mode: "fix"\|"match", reference_media_id?}` | colour settings per recording (`results[media_id] = {color, before, after, changed}`), measured on frames from the edit; nothing is changed on the server |
| POST | `/api/projects/{pid}/command/ai` | `{text, playhead}` | the local AI (Ollama, if running) rewrites a request as editor command lines (`{lines}`); 409 when there's no local AI. The Editor checks and runs the lines itself |

Schema v10 adds `timeline.multicam` (`{main_media_id, angles: [{media_id, offset, mic_media_id, mic_offset, label}], mode, wide, min_shot, pace, switches}`; media in it can't be deleted while it's on), title templates `chart`, `ring`, `list`, `progress`, `quote`, `end_screen`, title `items: [{label, value}]` (max 10) and format `percent`. A progress bar may last up to 4 hours (other titles 600 s).

## Thumbnail Maker (`/api/projects/{pid}/thumbnails`)
| Method | Path | Description |
|---|---|---|
| GET | `` | providers (no keys), context, cached analysis for the current edit, saved designs |
| POST | `/analyze` | job: frames + summary of the final edit |
| POST | `/concepts` | `{context, seed}` → 3 concepts + headlines, or `{needs_context}` |
| POST | `/generate` | `{concept, use_references, consent_external}` → artwork job. 409 no provider, 428 consent needed |
| POST | `/designs` | `{concept, workflow, art_asset?}` → new design |
| GET/PUT/DELETE | `/designs/{did}` | draft (+ staleness) / autosave draft / delete |
| POST | `/designs/{did}/versions`, `/versions/{vid}/restore`; PUT `/versions/{vid}` | immutable versions, restore into draft, rename |
| POST | `/designs/{did}/duplicate` | copy |
| POST | `/designs/{did}/export?format=jpg\|png[&version=]` | raw image body → validated + saved (422 with report if invalid) |
| POST | `/refine` | `{design, instruction}` → updated design, notes, optional regeneration prompt |
| POST | `/frame?t=` · `/assets` | frame at a timeline time · upload an image |
| GET | `/assets/{aid}` · `/exports` · `/exports/{name}` | files |

## Jobs
| Method | Path | Description |
|---|---|---|
| GET | `/api/jobs?project_id=` | newest first |
| GET | `/api/jobs/{jid}` | `status` (queued/running/succeeded/failed/cancelled/interrupted), `stage`, `stage_index/count`, `progress` (0–1 or null = not measurable), `error`, `error_detail`, `result` |
| POST | `/api/jobs/{jid}/cancel` | |
| POST | `/api/jobs/{jid}/retry` | failed/cancelled/interrupted only |

The project schema is in `backend/app/schema.py`.
