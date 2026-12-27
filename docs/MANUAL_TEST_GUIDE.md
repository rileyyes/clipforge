# Hands-on test guide: Phases 4–15

A checklist for trying the new features on your own videos. Each step says what you should see. If something doesn't match, note the step number and what happened. Screenshots help, and so do the **Details** text of any failed job.

**Before you start.** The easiest way is to double-click **`Update RJClip.bat`** in the rjclip folder. It gets the latest version, installs what's needed (including speech-to-text) and starts RJClip. Or do it by hand:

```powershell
cd C:\Users\Riley\rjclip
git pull
cd frontend; npm run build
cd ..\backend; .venv\Scripts\activate; pip install -r requirements.txt
python -m app.main
```

Open http://127.0.0.1:8765. For bleeps and captions, also install the free transcriber once: `pip install -r requirements-ai.txt`.

Use a 2–10 minute video with talking, a few loud reactions and at least one swear word.

---

## Phase 4: effects, captions, audio

| # | Do this | You should see |
|---|---|---|
| 4.1 | Editor → **Effects** tab → **Transcribe speech** | Progress bar, then "1 of 1 clip source(s) transcribed ✓" |
| 4.2 | Pick the sound *quack* → **Find & bleep swears** | Each swear listed with its context; low-confidence ones are marked "review". Orange marks appear on the timeline |
| 4.3 | Play over a bleep | The quack plays and the original word can't be heard |
| 4.4 | Comedy edits → *Balanced* → **Auto-place** | Zooms, shakes, pop-up text and sound effects on your loudest reactions, never stacked on each other |
| 4.5 | Tick **Burn animated captions into the export**, try each style | Captions in the preview; censored words show as `s***` |
| 4.6 | Audio: turn on noise removal + voice enhance; set A2 to the music role (♪) and put music there | Music gets quieter whenever you talk (after export) |
| 4.7 | **Export** | The report shows ✓ for every check, including loudness ≈ −14 LUFS. In the file, the bleeps, captions and effects are all there |

## Phase 5: one-click AI edit + version history

| # | Do this | You should see |
|---|---|---|
| 5.1 | AI Auto Editor → analyse → in **Finishing touches** tick bleeps, comedy (*Balanced*), captions and audio polish → **Send to Manual Editor** | Short messages listing what was added. If you have no transcript yet, it says bleeps/captions were *skipped* and why |
| 5.2 | Editor → **History** tab | A "Before AI edit" version, if the timeline had clips before |
| 5.3 | **Save this version**, name it "First cut". Then delete a clip | Saved; the clip is gone |
| 5.4 | **Compare** on "First cut" | Red bars show the footage you cut, "−X s cut", and clip counts for A and B |
| 5.5 | **Restore** "First cut" | The deleted clip is back; a "Before restoring…" version appears |
| 5.6 | Restore "Before restoring…" | You're back to the version without the clip |

## Phase 6: advanced editor

| # | Do this | You should see |
|---|---|---|
| 6.1 | Select a video clip → **Clip** tab → Rotation 90° | The preview turns at once |
| 6.2 | Crop **Left** 20% | The left edge disappears; the rest stays where it was |
| 6.3 | Colour → Look **Black & white**, then try Cinematic; move Temperature | The preview changes. It's an approximation, and the export is exact |
| 6.4 | Slow zoom: playhead at the clip's start → ◆ next to Scale. Move the playhead 3 s later → drag Scale to 130% | Two ◆ marks on the clip; scrubbing between them zooms smoothly in the preview |
| 6.5 | On the ◆ at the start, set "To next keyframe" to **Ease in/out** | The zoom starts and ends gently |
| 6.6 | Trim the start of that clip by 1 s | The zoom still happens on the same footage |
| 6.7 | Picture-in-picture: drag a clip to **V2**, set Scale 35% and position X 600 / Y −300, then keyframe X so it slides in | A small window over V1 that moves, both in the preview and in the export |
| 6.8 | Select an audio clip → ◆ Volume at one point, then a lower value 1 s later | The volume dips there; ◆ marks show on the audio clip |
| 6.9 | Transition into a clip: try *Wipe left*, *Circle open*, *Zoom in*, *Dip to white* | After export, each plays between the two clips (the preview shows a cut) |
| 6.10 | Press **Play** and watch the **L/R meters** at the right of the preview | Green bars move; yellow near −12 dB, red near clipping. The small red light means it clipped (click it to reset) |
| 6.11 | Click **Light preview** | Plays a 540p copy (smoother on slow PCs). The first time, it makes the copies in the background |
| 6.12 | Zoom the timeline far in on an audio clip | The waveform stays detailed. For files imported before this update, click ⟳ on the file in Media to rebuild it |
| 6.13 | Export, then change one clip and export again | The second export is much faster: only the changed part re-renders. Settings shows the render cache size |

## Phase 7: your own sounds & images, launcher

| # | Do this | You should see |
|---|---|---|
| 7.1 | Close RJClip, then double-click **`Start RJClip.bat`** in the rjclip folder | A window that sets things up (first time only), then the browser opens RJClip |
| 7.2 | Editor → **Effects** → *My sounds & images* → **Record sound**. Allow the microphone, say something funny, then **Stop** | A player with your take. Silence at the start and end is trimmed after saving |
| 7.3 | Name it → **Save** | It appears under *Sounds* with its length and a "mic" tag |
| 7.4 | Press **Bleep** on your sound, then **Find & bleep swears** | Swears are bleeped with *your* sound. The bleep sound list shows it as ★ name |
| 7.5 | Move the playhead → **Add** on your sound | A sound effect at the playhead that plays its full length |
| 7.6 | **Import image** → pick a PNG/JPG → **Add** | It pops up on screen at the playhead |
| 7.7 | Open **another project** → Effects | The same sounds and images are there |
| 7.8 | AI Auto Editor → Finishing touches → bleep sound list | Your sounds are listed with ★ |
| 7.9 | Delete a sound from the library that a project uses, then export that project | The export still has the sound (each project keeps its own copy) |
| 7.10 | Open http://127.0.0.1:8765/api/docs | A list of every API route |

## Phase 8: Shorts, publishing, YouTube, faster re-exports, portable package

Use a project whose recording has been **analysed** (AI Auto Editor → Analyse), ideally with speech transcribed.

| # | Do this | You should see |
|---|---|---|
| 8.1 | **Shorts** (phone icon) → choose the project | *Best moments*: up to a few 15–60 s moments, each with a score and why |
| 8.2 | Pick one → **Make Short** (captions on) | A new project under *Your Shorts*, 9:16. Open it: the picture follows your face (or the movement) smoothly, captions in the middle |
| 8.3 | Export that Short | A vertical 1080×1920 MP4 that passes all checks |
| 8.4 | AI Auto Editor with a transcript → *Humor* or *Story* style | Moments with laughs, punchlines or stories rank higher, and the reasons say so |
| 8.5 | *(Optional, only if you run Ollama)* Start Ollama with a model, reload the AI Auto Editor | A **Rate moments with local AI (model)** button; afterwards moments it liked show "AI: …" in the list |
| 8.6 | **Publish** → choose the project | Chapters starting at 0:00, title ideas, a description with the chapters, tags. Problems (e.g. chapters < 10 s apart) are listed in plain words |
| 8.7 | Edit a chapter title, the title and tags, then reload the page | Your edits are kept |
| 8.8 | *(Optional)* Publish → follow the steps to connect YouTube (needs your own Google API client, see docs/YOUTUBE.md) | "Connected: *your channel*" |
| 8.9 | *(Optional)* Choose an export → **Upload to YouTube** (leave it **Private**) | It asks you to confirm, shows progress, then a link. The video is private on YouTube with your title, description, tags and thumbnail |
| 8.10 | Effects → *My sounds & images* → press **#** on a sound and give it the keyword "laugh" → *Suggestions from your library* → **Suggest** | Suggested spots for it near laughs or loud reactions; **Add all** puts them on the timeline |
| 8.11 | Thumbnails → add your own image or *From my library* → **Cut out subject** | The person/object is cut out from the background as a new layer |
| 8.12 | Export a project, then export it again without changes | The second export is much faster; the report says all blocks were reused |
| 8.13 | Add one flash in the middle, export again | Faster than the first export; the report says most blocks were reused; the flash is in the video |
| 8.14 | *(Portable package)* GitHub → Actions → latest green **CI** run → *Artifacts* → download **RJClip-portable-win64**, unzip, double-click `RJClip.bat` | RJClip opens without using your installed Python/FFmpeg (Windows may warn first: *More info → Run anyway*). Your projects are there (same workspace) |

## Phase 9: face cam, smoother jump cuts, new transitions

You need a game/screen recording and a webcam video of the same session (OBS + the Windows Camera app at the same time works; see the chat notes). Both should have sound.

| # | Do this | You should see |
|---|---|---|
| 9.1 | Import both videos into one project; put the game on the timeline | Both in Media |
| 9.2 | Editor → **Cam** → pick the webcam video → **Add face cam** | A job "Line up face cam", then a message saying how far apart they were. Play it: your lips match your voice |
| 9.3 | If it's slightly off, press **−1 frame** / **+1 frame** | It moves by one frame each time |
| 9.4 | Try each corner, the **Size** slider, **Circle**, a border colour | The preview follows every change |
| 9.5 | **Crop to my face** | The cam zooms in on your head and shoulders |
| 9.6 | Cut the game clip in a few places (or run the AI Auto Editor) and play | The face cam always shows the matching moment |
| 9.7 | Put the playhead somewhere, **Hide from here**, move on 5 s, press again | The cam fades out there and back in after |
| 9.8 | **Full screen on my biggest reactions** (needs the recording analysed) | On loud reactions the cam fills the screen briefly |
| 9.9 | Tick **Remove my background** | A job prepares it (under half the length of the cam video on a 2-core PC; faster on yours); then "Ready for export" |
| 9.10 | Export | The cam is where you put it; with background removal, just you over the game |
| 9.11 | Toolbar → **Smooth jump cuts…** → *Zoom punch-in*, then export | Every other piece after a jump cut is slightly zoomed in, like a second camera |
| 9.12 | Try *Quick blend* and *Whip pan*; then *Plain cuts* | Short blends / whip pans at the jump cuts; *Plain cuts* removes them again |
| 9.13 | AI Auto Editor → Finishing touches → **Smoother jump cuts** → *Zoom punch-in* → Send to Manual Editor | The report says how many jump cuts were smoothed |
| 9.14 | Clip tab → Transition → try **Spin**, **Glitch**, **Light leak**, **Whip pan**, **Flash cut** and export | Each one shows in the export (the preview still shows a plain cut) |
| 9.15 | Shorts → a moment → Face cam: **Stacked** → Make Short → export | Face cam on the top 40%, the game below |

## Phase 10: edit by transcript, fillers & retakes, titles, blur, beat

Use a talking video with speech transcribed (Effects → Transcribe speech), ideally with a few "um"s and a sentence you restarted.

| # | Do this | You should see |
|---|---|---|
| 10.1 | Editor → **Script** | Your edit as text; the current word lights up as it plays; fillers marked yellow, retakes purple |
| 10.2 | Click a word | The playhead jumps there |
| 10.3 | Drag across a few words → **Cut** (or Delete) | They're gone from picture and sound; the timeline closes up; Ctrl+Z brings them back |
| 10.4 | **Remove N filler words**, then **Remove N retakes** | The "um"s and first tries are gone and it still sounds natural |
| 10.5 | AI Auto Editor → Finishing touches → tick **Remove filler words** and **Remove retakes** → Send to Manual Editor | The report says how many were removed |
| 10.6 | **Text** → **Lower third** → type your name and a second line | It slides in at the bottom-left of the preview |
| 10.7 | Try **Big title**, **Top banner**, **Subscribe**, **Chapter card**; change colours, position, size | Each one in the preview; export them and compare |
| 10.8 | **Blur** → **Draw a blur** → drag over something | A blurred box there for 3 s |
| 10.9 | Put the playhead on a face → **Blur faces here** | An oval blur on each face |
| 10.10 | Select a blur → **Follow it** (on something that moves) | After a moment "Following it now"; the blur moves with it in the preview |
| 10.11 | Try **Pixelate** and **Black box**; export | The export hides it the same way |
| 10.12 | Put a song on the music track (♪) → **Beat** → **Find the beat** | Its BPM, and green marks on the timeline |
| 10.13 | Make a few cuts → **Snap cuts to the beat** | The cuts move onto the green marks; play it: the cuts land on the beat |
| 10.14 | **End the music with the video** | The song ends with the video with a fade |

## Phase 11: polish

| # | Do this | You should see |
|---|---|---|
| 11.1 | Add a title and a blur | A **Text·Blur** lane above V1 with a purple and a blue bar |
| 11.2 | Click a bar; drag it; drag its right edge | The right tab opens with it selected; it moves; it gets longer |
| 11.3 | Ripple delete (Shift+Delete) a clip before a title | The title moves left with the video; Ctrl+Z puts it back |
| 11.4 | Add a transition (Clip tab) and play over the cut | The preview shows the transition (not a plain cut) |
| 11.5 | Press **?** | A list of keyboard shortcuts |
| 11.6 | Press **L**, then **K**, then **J** | Plays, pauses, jumps back 2 s |
| 11.7 | **Guides** under the preview (try a 9:16 Short too) | Safe-area boxes; on a Short, where YouTube's buttons and text go |
| 11.8 | Make the window smaller (or try a 1280×720 laptop) | Everything still fits: Export button, all side tabs, no overlapping |

**Known preview limits (the export is always exact):** colour and transitions are look-alikes, face cam background removal only appears in the export, and titles/blur are drawn by the browser in the preview (close, not identical).

## Phase 12: editing basics that were skipped

| # | Do this | You should see |
|---|---|---|
| 12.1 | Click a clip, then **Ctrl-click** (or Shift-click) another; drag one of them | Both move together, keeping the gap between them, with their sound. Ctrl+Z puts them back |
| 12.2 | Press **Ctrl+A** | Every clip is selected (not ones on locked tracks) |
| 12.3 | Select a video clip and press **Ctrl+L** (or the chain button) | "Unlinked": now drag just the sound a little. The picture stays put |
| 12.4 | Drag the sound back into line (edges snap), select both, **Ctrl+L** | "Linked": they move together again. If they don't line up, it tells you to line them up first |
| 12.5 | Press **M** at a few places | A flag on the ruler and a bar above the timeline: type a name, pick a colour. **Done** closes it |
| 12.6 | Press **Shift+←** / **Shift+→**; drag a flag; select one and press **Delete** | Jumps between markers; the marker moves; it's gone |
| 12.7 | Ripple delete a clip before a marker | The marker moves left with the video |
| 12.8 | **Publish** → Chapters: *From my timeline markers* → **Write it for me** | Chapters named like your markers, the first at 0:00 (an "Intro" is added if needed). Works even without a transcript. YouTube's rules are still checked (3+ chapters, 10 s apart) |
| 12.9 | Close RJClip, rename or move a recording out of `workspace\projects\<project>\media\original`, reopen | "file missing" in the Media panel and a note at the top |
| 12.10 | Click **Find file** and pick the recording (any name) | "Relinked", the clips play again. A different or too-short file is refused with the reason |

**Notes:** moving several clips keeps each on its own track (drag one clip on its own to move it to another track). If you relink to a *different* file (for example a re-export), its old transcript and analysis are reset, so check the cuts still line up.

## Phase 13: change an effect's time

| # | Do this | You should see |
|---|---|---|
| 13.1 | AI Auto Editor with comedy edits (or add a **Pop-up text** yourself) → Editor → **FX** tab → scroll to **Effects** | Each effect has an **At** box with its time |
| 13.2 | Click the box, type a new time (`20.8`, `0:20.8` or `1:02.5`), press **Enter** | The box shows the new time, the preview jumps there and the effect plays there |
| 13.3 | **−0.1s** / **+0.1s** | It moves by a tenth of a second each click |
| 13.4 | Move the playhead somewhere, click **To playhead** | It starts at the playhead |
| 13.5 | Type `abc`, or a time past the end of the video | Goes back to the old time; past the end you get "no footage" |
| 13.6 | Type a time, then press **Esc** instead of Enter | Nothing changes |
| 13.7 | Ctrl+Z, then export | Undo moves it back; the export shows it at the time you set |

**Note:** moving a bleep moves both the beep and the part of the sound that's silenced, so it's the way to line a bleep up with its word if it's slightly early or late (use ±0.1s). The masked word in the captions follows the bleep too.

## Phase 14: background music and captions

| # | Do this | You should see |
|---|---|---|
| 14.1 | Editor → **Music** tab → **Import** a song you have the rights to (mp3, m4a, wav…) | It's picked in the Song list |
| 14.2 | Type **From** and **To** (e.g. `0:10` and `1:30`), or use the **Playhead** buttons / **Whole video** → **Add music** | A message like "looped 3×" if the song is shorter; the song appears on the A2/Music track and in "Music in this video" |
| 14.3 | Play it | The music fades in, loops with a short dip, fades out at the end, and goes quieter while you talk (try "Lower the music while you talk": A lot) |
| 14.4 | Drag the item's volume slider; click the trash icon; Ctrl+Z | Louder/quieter in the export; removed; back |
| 14.5 | FX tab → **1 · Transcript**, then **4 · Captions** → turn them on | Captions now show **in the preview** while you play, in the style/size/position you pick |
| 14.6 | Script tab → **double-click** a wrong word → type the right one → Enter | "Fixed: …", the preview caption changes, the word is highlighted |
| 14.7 | Export, and FX → **Download .srt** | The burned-in captions and the .srt both have the fixed word |

**Notes:** the caption preview is a close look-alike; the export is exact. Fixing a word changes only its text (not when it's said). If you transcribe that recording again, its fixes are replaced.

## Phase 25: the new timeline and look

| # | Do this | You should see |
|---|---|---|
| 25.1 | Open a project and press **Fit timeline** (last button above the timeline) | Clips show pictures from the right moments, with waveforms under them |
| 25.2 | Press the scene button (two frames, near the zoom slider) | It turns gold when it's done; dashed lines mark where new shots start. Click one: the playhead jumps there |
| 25.3 | Effects tab → add a zoom. Drag it along the **Effects** lane, then pull its right edge | It moves and gets longer; Ctrl+Z takes each back. Click it: its settings open |
| 25.4 | Zoom in a few times, then click and drag in the thin **overview** strip above the ruler | The timeline jumps, and scrolls along with the outlined window |
| 25.5 | Press the track height button (stacked rows) three times | Tall, short, then back to medium |
| 25.6 | Move the mouse across a recording's picture in the Media panel | You skim through it; the time follows |
| 25.7 | Music tab → **Music library** → ▶ on a few songs, then **Add** | You hear it (the first time takes a few seconds), then it sits on a music track. **Please say which ones sound bad: no person has listened to them yet** |
| 25.8 | Moon / sun button at the bottom left | The light theme; everything stays readable |

## Phase 24: the copilot

| # | Do this | You should see |
|---|---|---|
| 24.1 | Press `/`, type **remove the silence**, Enter | The Copilot panel shows the step working, then how many pauses it cut. A gold bar over the preview says it's a preview |
| 24.2 | Press **Before**, then **After** | Before: the parts to go are striped. After: the shorter edit; play it to judge |
| 24.3 | **Keep**, then Ctrl+Z | The edit is saved in one step, and one undo brings everything back |
| 24.4 | Ask **remove the silence and add zooms**, switch one step off, then **Keep** | Only the other step is applied |
| 24.5 | Ask **make a 30-second highlight reel**, then **Discard** | A short edit appears, then your own edit is back untouched |
| 24.6 | Ask **find the funny moments** on a video with laughing | Named markers where people laugh. Real laughter hasn't been tested yet, so tell me what it misses |
| 24.7 | Ask for something odd ("make it look awesome") | It says it can't do that yet and lists what it can do |
| 24.8 | Text tab → add a picture → turn it with the round handle on the preview; upload a GIF | The picture turns; the GIF plays in the preview and the export |
| 24.9 | Key a picture's Across twice, click the first key, pick **Overshoot** or drag the curve's handles | It moves past its place and settles |
| 24.10 | Thumbnails → open a design and look at its score card; save two versions and press **Compare** | A score with what to fix; both versions side by side |

## Phase 23: pictures that move

| # | Do this | You should see |
|---|---|---|
| 23.1 | Effects tab → Images → add a picture (or use one already in the project). Text tab → **Pictures over the video** → pick it → **Add at playhead** | The picture appears on the preview from the playhead, for 4 seconds; the picture's name is listed with its start time |
| 23.2 | Set **Motion** to **Zoom in**, then move the playhead through the picture | The picture grows over half a second, then stays bigger. Export and check: it's bigger later |
| 23.3 | Motion → **Shake**, then **Slide in from left** and **Bounce** | Shake jitters for about a second; the slide comes in from the left edge over half a second; bounce drops and rebounds |
| 23.4 | Motion → **Ken Burns**, Strength 80% | The picture zooms and drifts slowly over its whole length |
| 23.5 | Motion → **No motion**. Move the playhead inside the picture, press **Key** next to Across | A keyframe chip shows the time and the value (e.g. 0.0s → 50%) |
| 23.6 | Move the playhead 2 s further on, type `90` in the **Across** box and press Enter | A second key at that time; the picture slides across between the two |
| 23.7 | Click **×** on a keyframe chip, then press Ctrl+Z | The keyframe goes, then comes back |
| 23.8 | Set **Opacity** keys (e.g. 0 at the start, 100% a second later) | The picture fades in between the two keys |
| 23.9 | Export the project | The picture is in the video at the same place and size as in the preview, and it moves as you set it |
| 23.10 | Remove the picture (Remove picture), then Ctrl+Z | It goes and comes back with its keyframes and motion |
| 23.11 | Text tab → Pictures over the video → **Upload picture…** → pick a JPEG or WebP from your computer | The picture is added to the picker and selected; no need to visit Effects |
| 23.12 | Pick a picture and press **Intro card** | A black frame with the picture in the middle appears at the playhead for 4 seconds: it fades in over half a second, holds, and fades out |
| 23.13 | Select a picture overlay and tick **Black background behind the picture** | The area around the picture goes black, and it fades with the picture; the export matches the preview |

## Phase 22: a roomier, easier editor

| # | Do this | You should see |
|---|---|---|
| 22.1 | In the editor, hover the left edge of the tool panel (right side) and drag it left | The panel gets wider, the tab names appear, the preview gets smaller. Reload the page: the size is kept |
| 22.2 | Drag the edge between the media bin and the preview, and the bar above the timeline | Both resize. Double-click any divider: everything goes back to normal |
| 22.3 | Click ‹ in the Media header | The media bin folds to a thin strip and the preview grows; › opens it again |
| 22.4 | Press **Ctrl+K**, type `mixer`, press Enter | The Music tab opens at the Sound mixer, which flashes. Try `blur`, `subtitles`, `green screen`, `export`, `theme` |
| 22.5 | Click a section heading in the tool panel (e.g. SOUND MIXER) | It folds to just its heading (▸). Click again to open. It stays folded after a reload |
| 22.6 | Text tab | Small previews of every title style in groups; clicking one adds it at the playhead |
| 22.7 | Open the History (Saves) tab, then click a clip on the timeline | History stays open; the Clip tab gets a small red dot (its settings are there) |
| 22.8 | Look at the track names on the left of the timeline | Sound tracks say Voice / Music / Voice-over; a track turned down in the mixer shows its % |
| 22.9 | Import 5+ files | A search box and All / Video / Audio filter appear in the media bin; widen the bin and the files show as tiles |
| 22.10 | Click the sun at the bottom of the left bar | Light theme everywhere (the preview stays dark); the moon switches back. Kept after a reload |
| 22.11 | Make the window small (about 1024×640) | Everything still fits; the preview stays usable |

## Phase 21: multicam, motion graphics, auto colour, edit by typing

| # | Do this | You should see |
|---|---|---|
| 21.1 | Editor → **AI** tab (or press **/**) → type `add a zoom at 0:05; music to 30%` → Enter | Both happen; the log shows ✓ lines. **Ctrl+Z** (outside the box) takes both back |
| 21.2 | Try `cut 0:10 to 0:20`, `add a bar chart`, `add a marker "Intro" at 0:00`, `go to 1:00`, `mute A2` | Each does what it says. **Examples** shows more |
| 21.3 | Type something it doesn't know (`make it pop`) | Without Ollama: "I don't know … yet" and the examples. With Ollama running: it's turned into commands (shown as "AI: …") |
| 21.4 | Two cameras of the same conversation (e.g. phone + webcam, both with sound), the main one's edit on V1 → AI tab → **Multicam** → Cam 1 = main, Cam 2 = the other (and each person's mic if you have separate ones) → **Line up & switch** | After a moment V1 is cut into shots of both cameras, following who talks; the share line shows how much each camera got. Play it: lips match the voice on both cameras |
| 21.5 | Select a shot on V1 → click another **Cam** button | That shot changes camera |
| 21.6 | **Match colours to Cam 1** | Cam 2's shots get colour settings that look like Cam 1 |
| 21.7 | Switch to **at a steady pace**, set about every 5 s → **Redo the switching** | Cuts roughly every 5 s, at pauses. **Back to one camera** puts the main one back everywhere |
| 21.8 | Select a dark or blue-ish clip → Clip tab → Colour → **Auto fix** | The sliders move and the picture looks normal; every clip of that file changes; your look stays |
| 21.9 | Text tab → **Bar chart** → type names and numbers | Bars grow one after another with numbers rolling up |
| 21.10 | **Percent ring**, **List reveal**, **Quote card** | The ring fills to the % while the number rolls; points appear one by one; the quote fades in line by line |
| 21.11 | Add markers (M), then **Progress bar** | A bar along the bottom fills as the video plays, with a tick at each marker and the chapter name above it |
| 21.12 | **End screen** | Covers the last 20 s with room for two videos and the subscribe button (add the real ones in YouTube Studio) |
| 21.13 | Export | Camera switches, colours and graphics are all in the video |

**Notes:** multicam goes by loudness: a mic that also hears game sound or music counts it as talking, so separate mics work best. A camera with no sound can't be lined up automatically. Auto colour's white balance assumes the scene is neutral on average, so it only takes most of a cast away.

## Phase 20: sound mixer and blend modes

| # | Do this | You should see |
|---|---|---|
| 20.1 | Put a movie or game clip on V1 (its sound on A1) and a song on A2 → **Music** tab → scroll to **Sound mixer** | One row per sound track (A1 *recording*, A2 *music*) with a level slider, **M** (mute) and **S** (solo), plus **Sound effects & bleeps** |
| 20.2 | Play, and drag A2 down to about 30 % | The song gets quieter right away; the row shows *30 % · −10 dB*. Double-click the slider → back to 100 % |
| 20.3 | Click **S** on A2 | Only the song plays (the movie sound goes quiet); a yellow note says solo is on. Click **S** again to hear both |
| 20.4 | Add a sound effect (Effects tab → Add at playhead → Sound), then lower **Sound effects & bleeps** | The effect (and any bleeps) gets quieter |
| 20.5 | **Reset** | Every track back to 100 %, no solo (mutes stay as they were) |
| 20.6 | Put a light-leak, fire, dust or lens-flare clip (on a black background) on **V2** above your footage → select it → Clip tab → **Blend with the picture under it** → **Screen** | The black disappears in the preview and only the light shows over your footage |
| 20.7 | Try **Multiply** with a paper/dirt texture (on white), **Overlay** / **Soft light** with film grain, **Add (glow)**, **Difference** | Each mixes as its name says; select a clip on V1 → the control is greyed out and says to use V2 or higher |
| 20.8 | Export | The mix and the blends are the same as in the preview |

**Notes:** with *Normalise loudness* on (Effects tab), the whole video is brought to that loudness at the end, so the mixer sets the *balance* between tracks rather than the overall loudness. Solo also applies to the export (a note reminds you). Blend modes use the same formulas in the preview (the browser) and the export (FFmpeg); soft light can differ very slightly.

## Phase 19: what well-edited videos do

| # | Do this | You should see |
|---|---|---|
| 19.1 | AI tab → **Pacing checker** → **Lively** | A score and a list of still stretches; red marks on the ruler where nothing changes for over 4 s |
| 19.2 | **Punch in** on one (or **Punch in all of them**) | Gentle zooms added; that stretch disappears from the list. Ctrl+Z undoes |
| 19.3 | Clip tab → **Slow push** → **Push in** on a photo or still shot | It zooms in slowly over the whole clip (preview and export) |
| 19.4 | Text → **Pop-up words** → Animation **Word by word** | The words pop in one after another |
| 19.5 | Effects → Captions on → **Make the key word of each line stand out** | One word per line bigger and in its own colour (numbers/amounts first) |
| 19.6 | Text → **Timer** | 0:10 counting down to 0:00, red for the last 10 s. Change **From** to 1:00 → **Real time** → it now runs a real minute |
| 19.7 | Text → **Money ticker** | $0 rolling up to $10,000 |
| 19.8 | Text → **Time & place** | DAY 1 / 6:00 AM typed out at the top left |
| 19.9 | Put a map screenshot on the timeline → Text → **Route on a map** → **Click the route on the preview** → click a few points → Enter | A line draws along your points, then a pin (with your text) at the end |
| 19.10 | Put a screenshot of an article on the timeline → Text → **Highlighter** → **Draw the box on the preview** → drag over a sentence | A highlighter sweeps over it |
| 19.11 | Add a transition, a zoom and a marker (M) → Effects → **Auto sound design** | Whoosh into the transition and zoom, a riser building into the marker and a hit on it. **Remove it** takes them away |
| 19.12 | Export | All of the above in the video |

## Phase 18: fonts, reaction & group tools, looks

| # | Do this | You should see |
|---|---|---|
| 18.1 | Settings → **Fonts** | The built-in fonts, each written in itself. **Add a font file** → pick a `.ttf`/`.otf` (e.g. from Google Fonts) → it's listed under yours |
| 18.2 | Editor → **Text** → **Pop-up words** → click the **Horror** style | Creepy red text with a glow in the preview. Try other styles, the **Font** list (your font is under *Yours*), **Outline**, **Shadow**, **Glow** |
| 18.3 | **Save as my style** | A ★ button with your style; use it on another title. × deletes it |
| 18.4 | **Emoji sticker** → pick 💀, drag it on the preview, change its colour | A tinted emoji sticker; it pops in |
| 18.5–18.8 | *(removed)* | The counter, callout card and tally screen were taken out of the app at your request. Nothing in the Text tab mentions counting any more. Projects that already used them still open and export as before |
| 18.9 | Put a clip on V1 and your narration on its own audio track → click that track's mic button until it shows **N** (narration) → export | The clip's sound gets quieter while you talk |
| 18.10 | Two mics on two audio tracks → Text → **Name tags**: name each, tick **Show name tags** → play | Each name lights up while that person is loud |
| 18.11 | A long session → **AI** tab → **Find funny moments** | A list of loud reactions with scores; click a time to jump there. **Mark them** adds markers; **Keep only these** cuts the rest (Ctrl+Z undoes) |
| 18.12 | **Effects** tab → **Combos** → **Meme zoom**, **Bass boosted**; click a few **Sound board** buttons while playing | Several effects at once; sounds dropped where the playhead was |
| 18.13 | Effects → Captions → **Caption font** | Captions in that font (preview and export) |
| 18.14 | Clip tab → **Look** → VHS tape / Old film / Horror / Vignette / Cinema bars | The look in the preview; same in the export |
| 18.15 | Make the window small (e.g. 1280×720) | The preview shows the whole picture (nothing cut off top or bottom) |
| 18.16 | Export | Fonts, name tags, stickers, bass boost and looks all in the video |

## Phase 17: polish

| # | Do this | You should see |
|---|---|---|
| 17.1 | Settings → **Show the tour again** → open a project in the editor | The tour: 7 steps, each pointing at a part of the screen. **Back**/**Next** work, keys like S or Delete do nothing behind it |
| 17.2 | Finish it (**Start editing**), reload the page | It doesn't come back. Start it again from Settings and press **Esc**: it closes |
| 17.3 | Put a title and a marker on the second clip of your timeline (and a blur, if you like) → drag that clip later | The title, marker and blur move with it; the ones on other clips stay put. **Ctrl+Z** puts it all back |
| 17.4 | Drag a face cam or B-roll clip on V2 | Titles and markers stay where they are |
| 17.5 | GitHub → Actions → latest green *CI* run → Artifacts → **RJClip-Setup-win64** → unzip → run `RJClip-Setup-win64.exe` | SmartScreen: *More info → Run anyway*. No admin prompt. Finish → RJClip opens in your browser; Start menu has **RJClip** |
| 17.6 | Windows Settings → Apps → RJClip → Uninstall | RJClip is removed; your projects in `RJClipWorkspace` are still there |

## Phase 16: smarter AI help

Needs a recording with a transcript (Script tab → Transcribe) for the best results.

| # | Do this | You should see |
|---|---|---|
| 16.1 | Editor → **AI** tab → **Check my hook** | A score out of 100, a verdict, and tips about your first 10 seconds |
| 16.2 | If offered, click **Cut slow start**, then **Check my hook** again | The silence before your first word is gone and the score goes up. Ctrl+Z undoes it |
| 16.3 | If offered, click **Add teaser** | A few seconds of your best moment play at the very start, then the video as before |
| 16.4 | Import a second recording that mentions something you also say (or is named after it, e.g. `castle tour.mp4`) → **Find B-roll** | Suggestions like “castle” → castle tour.mp4; **Preview it** jumps there; **Add B-roll** puts the clip on V2 over that moment |
| 16.5 | Voiceover → **Download the voice** (once, about 95 MB) | Progress, then the voice box appears. Turn off your internet after this to check it works offline |
| 16.6 | Type a sentence, pick a voice and speed → **Add voiceover** | A new audio clip at the playhead that says your sentence |
| 16.7 | Music tab → add a short song to the whole video with **Smooth loops** ticked | The song repeats with no gap or dip at each join |
| 16.8 | Import a calm song and an energetic one → **Match songs to the video** → **Use these songs** | Calmer stretches get the calm song, busier ones the energetic one |
| 16.9 | Export | Teaser, B-roll, voiceover and music all in the video |

## Phase 15: pro look

| # | Do this | You should see |
|---|---|---|
| 15.1 | **Settings → Brand kit**: upload a logo (PNG), an intro video, pick a corner, size, colours, caption style | Saved as you go; the logo shows in the box |
| 15.2 | Editor → **Text** tab → **Apply my brand kit** | Logo on the preview, the intro is first on the timeline, titles/captions recoloured. Ctrl+Z undoes the intro/colours; **Remove logo** takes the logo off |
| 15.3 | Text tab → **Pop-up words**, **Arrow**, **Circle**, **Box** | Each appears at the playhead; with it selected, drag it on the preview; Turn slider rotates it; try each Animation |
| 15.4 | Put a green-screen video on **V2** above your gameplay → select it → Clip tab → **Green screen: On** | The green disappears (preview close, export exact); Strength / Soft edge adjust the edge |
| 15.5 | Two clips at the playhead (V1 + V2) → **Side by side / Top / bottom / Picture-in-picture / Reset** | They rearrange; corner and size for picture-in-picture |
| 15.6 | Playhead on a clip → **Freeze frame** for 2 s | The picture holds, the sound pauses, then everything carries on |
| 15.7 | Select a clip, playhead on it → **Slow-mo** (or **Speed-up**) | A smooth slow-down and back up from the playhead; the video gets longer (or shorter) |
| 15.8 | Select a clip under 60 s → **Reverse this clip** | It plays backwards, sound too |
| 15.9 | Export | Logo, intro, shapes, green screen, layouts, freeze, ramp and reverse all in the video |

