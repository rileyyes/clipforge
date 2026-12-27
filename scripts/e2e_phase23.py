"""Browser end-to-end test of Phase 23 (picture overlays: motion presets, Ken Burns and keyframes).

At 1280×720, on an 8-second grey video with one picture in the project:
- Text tab → "Pictures over the video": Add at playhead puts a picture on the timeline where the
  playhead is; it shows in the preview from its start.
- Motion → Zoom in: the preview's picture grows with time; the saved project has the preset.
- Keyframes: move the playhead inside the picture, press Key for Across; a second keyframe at a
  later moment moves it. Keyframe chips show the time and the value; × removes one.
- Undo takes back the last edit; nothing sticks out of the side panel; no console errors.
- Export renders the picture: its pixels are at the picture's place at a time in the zoom.

Run:  python scripts/e2e_phase23.py      (needs Playwright + built frontend)
"""
import asyncio
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
TMP = Path(tempfile.mkdtemp(prefix="rjclip-e2e-p23-"))
WS = TMP / "ws"
PORT = 8825
B = f"http://127.0.0.1:{PORT}"
SECS = 8


def api(method, path, body=None, raw=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    hd = {"X-RJClip": "1"}
    if body is not None:
        hd["Content-Type"] = "application/json"
    with urllib.request.urlopen(urllib.request.Request(B + path, data=data, method=method, headers=hd)) as r:
        return json.loads(r.read() or b"{}")


def wait_job(jid):
    for _ in range(1500):
        j = api("GET", f"/api/jobs/{jid}")
        if j["status"] not in ("queued", "running"):
            return j
        time.sleep(0.2)
    raise TimeoutError(jid)


def hexid():
    return os.urandom(16).hex()


def setup():
    main = TMP / "main.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c=0x707070:s=320x180:r=25:d={SECS}",
                    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", str(main)], check=True)
    pid = api("POST", "/api/projects", {"name": "Picture test"})["id"]
    r = api("POST", f"/api/projects/{pid}/media?filename=main.mp4", raw=main.read_bytes())
    assert wait_job(r["job_id"])["status"] == "succeeded"
    media_id = r["media"]["id"]
    buf = io.BytesIO()
    Image.new("RGBA", (200, 120), (255, 255, 255, 255)).save(buf, format="PNG")
    pic = api("POST", f"/api/projects/{pid}/fx/images", raw=buf.getvalue())["id"]
    p = api("GET", f"/api/projects/{pid}")
    t = p["timeline"]
    t["tracks"][0]["clips"] = [{"id": hexid(), "media_id": media_id, "start": 0, "source_in": 0, "source_out": SECS}]
    api("PUT", f"/api/projects/{pid}/timeline", {"base_edit_revision": p["edit_revision"], "timeline": t,
                                               "output": {"width": 640, "height": 360, "fps": 25, "fit_mode": "fit"}})
    return pid, pic


def project(pid):
    return api("GET", f"/api/projects/{pid}")


async def main(pid, pic):
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        pg = await b.new_page(viewport={"width": 1280, "height": 720})
        errs = []
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and "404" not in m.text and "409" not in m.text else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))

        async def saved():
            await pg.wait_for_timeout(150)
            await pg.wait_for_function("() => /All changes saved/.test(document.body.innerText) && !/Unsaved|Saving/.test(document.querySelector('.ed-top')?.innerText || '')", timeout=15000)

        await pg.goto(B + f"/#/editor/{pid}")
        await pg.locator(".clip.video").first.wait_for()
        await pg.locator("button[title='Fit timeline']").click()
        clip0 = await pg.locator(".clip.video").first.bounding_box()
        x0, pps = clip0["x"], clip0["width"] / SECS

        async def seek(t):
            r = await pg.locator(".ruler").bounding_box()
            await pg.mouse.click(x0 + t * pps, r["y"] + r["height"] / 2)
            await pg.wait_for_timeout(250)

        async def no_overflow(where):
            wide = await pg.evaluate("""() => [...document.querySelectorAll('.pane-body')].filter(p => p.offsetParent).flatMap(p => {
                const r = p.getBoundingClientRect(); return [...p.querySelectorAll('*')].filter(e => { const b = e.getBoundingClientRect();
                return b.width > 0 && b.height > 0 && (b.right > r.right + 1 || b.left < r.left - 1); }).map(e => e.outerHTML.slice(0, 120)); }).slice(0, 5)""")
            assert not wide, (where, wide)

        def overlays():
            return project(pid)["timeline"].get("overlays", [])

        await pg.get_by_role("tab", name="Text", exact=True).click()
        panel = pg.get_by_test_id("overlay-panel")
        await panel.wait_for()
        await no_overflow("Text tab: picture overlays")

        # ---- add a picture at 1 s
        await seek(1.0)
        await panel.get_by_test_id("overlay-add").click()
        await panel.get_by_test_id("overlay-editor").wait_for()
        await saved()
        ov = overlays()
        assert len(ov) == 1 and ov[0]["asset"] == pic, ov
        assert abs(ov[0]["start"] - 1.0) < 0.1, ov[0]
        await pg.get_by_test_id("picture-overlay-preview").first.wait_for()

        # ---- zoom in: the preview picture grows
        await panel.get_by_label("Motion", exact=True).select_option("zoom")
        await saved()
        assert overlays()[0]["preset"] == "zoom"
        await seek(1.0 + 0.1)
        small = await pg.get_by_test_id("picture-overlay-preview").first.bounding_box()
        await seek(1.0 + 1.5)
        big = await pg.get_by_test_id("picture-overlay-preview").first.bounding_box()
        assert big["width"] > small["width"] * 1.15, (small, big)

        # ---- keyframes: Across at the start, then at 2 s into the picture
        await panel.get_by_label("Motion", exact=True).select_option("none")
        await saved()
        await seek(1.0 + 0.0)
        await panel.get_by_test_id("key-x").click()
        await saved()
        await seek(1.0 + 2.0)
        await panel.get_by_label("Across value at playhead").fill("90")
        await panel.get_by_label("Across value at playhead").press("Enter")
        await saved()
        xs = overlays()[0]["keyframes"]["x"]
        assert [round(k["t"], 1) for k in xs] == [0.0, 2.0], xs
        assert xs[1]["v"] > xs[0]["v"], xs
        await panel.get_by_test_id("keys-x").get_by_text("2.0s").wait_for()
        await seek(1.0 + 1.0)
        mid = await pg.get_by_test_id("picture-overlay-preview").first.bounding_box()
        await seek(1.0 + 2.0)
        end = await pg.get_by_test_id("picture-overlay-preview").first.bounding_box()
        assert end["x"] > mid["x"] + 5, (mid, end)                                  # it moves across

        # ---- remove one keyframe
        await panel.get_by_label("Remove Across keyframe at 0.0 seconds").click()
        await saved()
        assert [round(k["t"], 1) for k in overlays()[0]["keyframes"]["x"]] == [2.0]

        # ---- undo puts the keyframe back
        await pg.keyboard.press("Control+z")
        await saved()
        assert len(overlays()[0]["keyframes"]["x"]) == 2

        # ---- upload a JPEG straight from the panel: it's added to the picker and selected
        jpg = TMP / "cover.jpg"
        Image.new("RGB", (240, 160), (250, 40, 40)).save(jpg)
        before = await panel.get_by_test_id("pic-tile").count()
        await panel.get_by_test_id("overlay-file").set_input_files(str(jpg))
        await pg.wait_for_function("(n) => document.querySelectorAll('[data-testid=pic-tile]').length > n", arg=before)
        red = await panel.locator("[data-testid=pic-tile][aria-selected=true]").get_attribute("data-id")
        assert red != pic, "the uploaded picture should be selected"
        # a file that isn't a picture says so and adds nothing
        bad = TMP / "notes.png"
        bad.write_text("not a picture")
        await panel.get_by_test_id("overlay-file").set_input_files(str(bad))
        await panel.get_by_role("alert").wait_for()
        await pg.wait_for_timeout(200)
        errs[:] = [e for e in errs if "415" not in e]        # that refusal is expected

        # ---- intro card: the uploaded picture on black at 5 s, with a sound, holding the video back 3 s
        await seek(5.0)
        await panel.get_by_test_id("intro-open").click()
        await panel.get_by_label("Intro sound").select_option("impact")
        await panel.get_by_test_id("intro-add").click()
        await saved()
        card = [o for o in overlays() if o["asset"] == red]
        assert len(card) == 1 and card[0]["backdrop"] and card[0]["sound"] == "impact" and card[0]["duration"] == 3, card
        assert [k["v"] for k in card[0]["keyframes"]["opacity"]] == [0, 1, 1, 0], card
        starts = [c["start"] for c in project(pid)["timeline"]["tracks"][0]["clips"]]
        assert len(starts) == 2 and abs(starts[1] - starts[0] - card[0]["start"] - 3) < 0.05, starts     # the rest waits
        assert await panel.get_by_test_id("overlay-backdrop").is_checked()
        await seek(6.5)
        back = pg.get_by_test_id("picture-overlay-backdrop")
        await back.wait_for()
        assert float(await back.evaluate("e => getComputedStyle(e).opacity")) > 0.95
        await panel.get_by_test_id("overlay-backdrop").uncheck()
        await saved()
        assert not [o for o in overlays() if o["asset"] == red][0]["backdrop"]
        await panel.get_by_test_id("overlay-backdrop").check()
        await saved()

        # ---- turn it, resize it and drag it on the preview itself
        shot = pg.locator(".pic-stage.on")
        g = await pg.get_by_test_id("pic-size").bounding_box()
        size0 = [o for o in overlays() if o["asset"] == red][0]["size"]
        await pg.mouse.move(g["x"] + 6, g["y"] + 6); await pg.mouse.down(); await pg.mouse.move(g["x"] - 14, g["y"] - 8, steps=4); await pg.mouse.up()
        await saved()
        assert [o for o in overlays() if o["asset"] == red][0]["size"] < size0 - 0.02
        g = await pg.get_by_test_id("pic-turn").bounding_box()
        await pg.mouse.move(g["x"] + 6, g["y"] + 6); await pg.mouse.down(); await pg.mouse.move(g["x"] + 60, g["y"] + 50, steps=5); await pg.mouse.up()
        await saved()
        assert [o for o in overlays() if o["asset"] == red][0]["rotation"] > 15
        await pg.keyboard.press("Control+z"); await saved()
        assert abs([o for o in overlays() if o["asset"] == red][0]["rotation"]) < 0.01     # one undo for the whole drag

        # ---- an animated GIF: shows the frame for the playhead, in the preview
        gif = TMP / "blink.gif"
        fr = [Image.new("RGB", (80, 60), c) for c in ("red", "lime", "blue")]
        fr[0].save(gif, save_all=True, append_images=fr[1:], duration=400, loop=0)
        await panel.get_by_test_id("overlay-file").set_input_files(str(gif))
        await panel.locator(".pic-badge").wait_for()
        await seek(7.9)
        await panel.get_by_test_id("overlay-add").click()
        await saved()
        await seek(8.5)
        view = pg.locator(".pic-stage.on [data-testid=picture-overlay-preview]")
        assert await view.get_attribute("data-frame") == "1", await view.get_attribute("data-frame")

        # ---- a drawn curve: key Across twice, then "Overshoot"
        await seek(7.9)
        await panel.get_by_test_id("key-x").click(); await saved()
        await seek(8.7)
        await panel.get_by_label("Across value at playhead").fill("80")
        await panel.get_by_label("Across value at playhead").press("Enter"); await saved()
        await panel.get_by_test_id("keys-x").get_by_role("button", name="Across key at 0.0 seconds").click()
        await panel.get_by_role("radio", name="Overshoot").click(); await saved()
        g_id = [o for o in overlays() if o["asset"] not in (red, pic)][0]
        assert g_id["keyframes"]["x"][0]["curve"] == [0.34, 1.56, 0.64, 1], g_id
        await panel.get_by_test_id("curve-handle-1").scroll_into_view_if_needed()
        h = await panel.get_by_test_id("curve-handle-1").bounding_box()
        await pg.mouse.move(h["x"] + 5, h["y"] + 5); await pg.mouse.down(); await pg.mouse.move(h["x"] - 15, h["y"] + 25, steps=4); await pg.mouse.up()
        await saved()
        c2 = [o for o in overlays() if o["asset"] not in (red, pic)][0]["keyframes"]["x"][0]["curve"]
        assert c2 != [0.34, 1.56, 0.64, 1], c2
        await no_overflow("Text tab: curve editor")
        await pg.screenshot(path=str(TMP / "curve.png"))

        # ---- export: black around the red card, grey video before it
        j = api("POST", f"/api/projects/{pid}/exports", {"filename": "phase23", "quality": "draft"})
        jid = j.get("job_id") or j["id"]
        done = wait_job(jid)
        assert done["status"] == "succeeded", done
        out = sorted((WS / "projects" / pid / "exports").glob("*.mp4"))[-1]

        def frame(t):
            raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(t), "-i", str(out), "-frames:v", "1", "-f", "rawvideo",
                                  "-pix_fmt", "rgb24", "pipe:1"], capture_output=True, check=True).stdout
            return np.frombuffer(raw, np.uint8).reshape(360, 640, 3)
        assert frame(0.4)[10, 10].mean() > 90, frame(0.4)[10, 10]
        f = frame(6.5)
        assert f[10, 10].mean() < 20 and f[180, 320, 0] > 180 and f[180, 320, 1] < 90, (f[10, 10], f[180, 320])
        print("intro card in the export: corner", f[10, 10], "centre", f[180, 320])

        await no_overflow("Text tab: picture overlay editor")
        await pg.screenshot(path=str(TMP / "pictures.png"))
        assert not errs, errs
        await b.close()


if __name__ == "__main__":
    env = {**os.environ, "RJCLIP_WORKSPACE": str(WS), "RJCLIP_PORT": str(PORT), "RJCLIP_TRANSCRIBER": "off", "RJCLIP_LLM": "off"}
    srv = subprocess.Popen([sys.executable, "-m", "app.main"], cwd=ROOT / "backend", env=env,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(B + "/api/health")
                break
            except Exception:
                time.sleep(0.2)
        asyncio.run(main(*setup()))
        print("OK — screenshots in", TMP)
    finally:
        srv.terminate()
