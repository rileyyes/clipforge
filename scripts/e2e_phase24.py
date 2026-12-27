"""Browser end-to-end test of Phases 24 and 25: the copilot and the new timeline.

A 24-second recording: blue for 12 s, then orange; talking with a 4 s and a 3 s gap. The transcript
is written directly, so no speech model is needed.
- Timeline: clips show real pictures from their own moment, the scene change is marked, an effect
  can be dragged and stretched on its lane, captions have a lane, the overview jumps and scrolls,
  tracks have three heights, the media picture can be skimmed.
- Copilot: "remove silence" is a preview (nothing saved) with Before / After; other edits wait;
  Keep saves it as one undo step; a plan's step can be switched off; Discard leaves no trace.
- Music library: listen to a built-in song and add it to a music track.

Run:  python scripts/e2e_phase24.py      (needs Playwright + built frontend)
"""
import asyncio
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
TMP = Path(tempfile.mkdtemp(prefix="rjclip-e2e-p24-"))
WS = TMP / "ws"
PORT = 8826
B = f"http://127.0.0.1:{PORT}"
SECS = 24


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
    main = TMP / "talk.mp4"
    syll = "+".join(f"between(t,{a},{b})" for a, b in ((0, 5), (9, 15), (18, 24)))
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x2040c0:s=640x360:r=25:d=12", "-f", "lavfi", "-i", "color=c=0xe08020:s=640x360:r=25:d=12",
                    "-f", "lavfi", "-i", f"aevalsrc='0.4*({syll})*sin(2*PI*180*t)*(0.55+0.45*sin(2*PI*4*t))+0.0008*random(0)':s=48000:d={SECS}",
                    "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-map", "2:a",
                    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", str(main)], check=True)
    pid = api("POST", "/api/projects", {"name": "Copilot test"})["id"]
    r = api("POST", f"/api/projects/{pid}/media?filename=talk.mp4", raw=main.read_bytes())
    assert wait_job(r["job_id"])["status"] == "succeeded"
    mid = r["media"]["id"]
    words = [{"start": round(s + i * 0.5, 2), "end": round(s + i * 0.5 + 0.4, 2), "text": w, "p": 0.9}
             for s, line in ((0.1, "welcome back today we are painting the old garage door"), (9.1, "first we sand the paint off because it is peeling everywhere"),
                             (18.1, "and now the garage finally looks brand new again thank you")) for i, w in enumerate(line.split())]
    talk = lambda t: t < 5 or 9 <= t < 15 or t >= 18  # noqa: E731
    an = WS / "projects" / pid / "analysis"
    an.mkdir(parents=True, exist_ok=True)
    (an / f"{mid}.json").write_text(json.dumps({"version": 1, "media_id": mid, "duration": SECS, "hop": 0.05, "motion": [], "cuts": [], "words": words,
                                               "rms_db": [-18.0 if talk(i * 0.05) else -62.0 for i in range(SECS * 20)]}))
    p = api("GET", f"/api/projects/{pid}")
    t, link = p["timeline"], hexid()
    for k in (0, 2):
        t["tracks"][k]["clips"] = [{"id": hexid(), "media_id": mid, "start": 0, "source_in": 0, "source_out": SECS, "link_id": link}]
    fx = [{"id": hexid(), "kind": "zoom", "media_id": mid, "source_time": 2.0, "duration": 1.0}]
    api("PUT", f"/api/projects/{pid}/timeline", {"base_edit_revision": p["edit_revision"], "timeline": t, "effects": fx,
                                               "output": {"width": 640, "height": 360, "fps": 25, "fit_mode": "fit"}})
    return pid, mid


def project(pid):
    return api("GET", f"/api/projects/{pid}")


def length(pid):
    return max(c["start"] + (c["source_out"] - c["source_in"]) / c["speed"] for c in project(pid)["timeline"]["tracks"][0]["clips"])


async def main(pid, mid):
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
        pg = await b.new_page(viewport={"width": 1366, "height": 768})
        errs = []
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and "404" not in m.text and "409" not in m.text else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))

        async def saved():
            await pg.wait_for_timeout(200)
            await pg.wait_for_function("() => /All changes saved/.test(document.body.innerText) && !/Unsaved|Saving/.test(document.querySelector('.ed-top')?.innerText || '')", timeout=15000)

        async def fit():
            await pg.locator("button[title='Fit timeline']").click()
            await pg.wait_for_timeout(200)
            c = await pg.locator(".clip.video").first.bounding_box()
            return c["x"], (c["width"] + 1) / (await pg.locator(".clip.video").first.evaluate("e => +e.title.split('· ').pop().split(':').reduce((a, x) => a * 60 + +x, 0)"))

        async def drag(x0, y, x1):
            await pg.mouse.move(x0, y); await pg.mouse.down(); await pg.mouse.move((x0 + x1) / 2, y, steps=5); await pg.mouse.move(x1, y, steps=5); await pg.mouse.up()

        async def no_overflow(where):
            wide = await pg.evaluate("""() => [...document.querySelectorAll('.pane-body, .pane-head, .transport, .ed-top')].filter(p => p.offsetParent).flatMap(p => {
                const r = p.getBoundingClientRect(); return [...p.querySelectorAll('*')].filter(e => { const b = e.getBoundingClientRect();
                return b.width > 0 && b.height > 0 && (b.right > r.right + 1 || b.left < r.left - 1); }).map(e => e.outerHTML.slice(0, 120)); }).slice(0, 5)""")
            assert not wide, (where, wide)

        await pg.goto(B + f"/#/editor/{pid}")
        await pg.locator(".clip.video").first.wait_for()
        x0, pps = await fit()

        # ---- real pictures on the clip, each from its own moment; a mark where the scene changes
        await pg.locator("[data-testid=filmstrip][data-drawn=yes]").first.wait_for(timeout=60000)
        px = await pg.evaluate("""() => { const c = document.querySelector('[data-testid=filmstrip]'), g = c.getContext('2d'), at = (u) => [...g.getImageData(Math.floor(c.width * u), c.height >> 1, 1, 1).data];
            const all = [...document.querySelectorAll('.clip.video [data-testid=filmstrip]')]; return [at(0.05), at(0.95), all.length]; }""")
        print("filmstrip start / end colours:", px[0][:3], px[1][:3])
        assert px[0][2] > 120 and px[0][0] < 90 and px[1][0] > 170 and px[1][2] < 90, px
        await pg.locator("[data-testid=waveform][data-drawn=yes]").first.wait_for(timeout=30000)
        mark = pg.get_by_test_id("scene-mark")
        assert await mark.count() == 0                                       # nothing is scanned until asked
        await pg.get_by_role("button", name="Scene changes and copilot marks").click()
        await mark.first.wait_for(timeout=60000)
        assert await mark.count() == 1
        await mark.click()
        assert (await pg.locator(".transport .tc").inner_text()).startswith("0:12.0")

        # ---- skim through a recording in the media library
        sk = await pg.get_by_test_id("skim").bounding_box()
        await pg.mouse.move(sk["x"] + sk["width"] * 0.75, sk["y"] + 10)
        await pg.locator(".scrub").wait_for()
        assert "0:18" in await pg.get_by_test_id("skim").inner_text()

        # ---- effects lane: drag, stretch, undo, click for settings
        fx = pg.get_by_test_id("ov-effect")
        bb = await fx.bounding_box()
        await drag(bb["x"] + 6, bb["y"] + 9, bb["x"] + 6 + 8 * pps)
        await saved()
        e = project(pid)["effects"][0]
        assert abs(e["source_time"] - 10) < 0.15, e
        bb = await fx.bounding_box()
        await drag(bb["x"] + bb["width"] - 2, bb["y"] + 9, bb["x"] + bb["width"] - 2 + pps)
        await saved()
        e = project(pid)["effects"][0]
        print("effect after drag and stretch:", e["source_time"], e["duration"])
        assert abs(e["duration"] - 2) < 0.15 and abs(e["source_time"] - 10) < 0.15, e
        await pg.keyboard.press("Control+z"); await pg.keyboard.press("Control+z"); await saved()
        assert project(pid)["effects"][0]["source_time"] == 2.0 and project(pid)["effects"][0]["duration"] == 1.0
        await fx.click()
        await pg.locator(f"[data-effect='{e['id']}']").wait_for()

        # ---- the copilot: a preview first, nothing saved
        rev = project(pid)["edit_revision"]
        await pg.locator(".tl-body").click(position={"x": 5, "y": 5})
        await pg.keyboard.press("/")
        ask = pg.locator("#rj-command")
        await ask.fill("remove the silence")
        await ask.press("Enter")
        keep = pg.get_by_test_id("cp-keep")
        await keep.wait_for(timeout=60000)
        assert "2 pauses cut" in await pg.get_by_test_id("cp-step").first.inner_text(), await pg.get_by_test_id("cp-step").first.inner_text()
        assert await pg.locator(".clip.video").count() == 3 and project(pid)["edit_revision"] == rev
        await pg.get_by_test_id("preview-flag").get_by_role("button", name="Before").click()
        assert await pg.locator(".clip.video").count() == 1 and await pg.get_by_test_id("ai-band").count() == 2
        await pg.screenshot(path=str(TMP / "before.png"))
        await pg.keyboard.press("Escape")
        await pg.locator(".tl-body").click(position={"x": 5, "y": 5})
        await pg.keyboard.press("m")                                         # an edit now would be lost: it waits
        await pg.wait_for_timeout(300)
        assert await pg.get_by_test_id("user-marker").count() == 0
        await pg.get_by_test_id("preview-flag").get_by_role("button", name="After").click()
        await no_overflow("copilot preview")
        await keep.click()
        await saved()
        d = length(pid)
        print("after 'remove the silence':", round(d, 2), "s")
        assert 17 < d < 18.5, d
        assert await pg.get_by_test_id("ai-mark").count() == 2
        await pg.locator(".tl-body").click(position={"x": 5, "y": 5})
        await pg.keyboard.press("Control+z"); await saved()
        assert abs(length(pid) - SECS) < 1e-6

        # ---- two wishes, one switched off
        await ask.fill("remove the silence and add animated captions")
        await ask.press("Enter")
        await keep.wait_for(timeout=60000)
        steps = pg.get_by_test_id("cp-run").last.get_by_test_id("cp-step")
        assert await steps.count() == 2
        assert await pg.get_by_test_id("caption-lane").count() == 1
        await steps.nth(0).locator(".switch").click()
        await pg.wait_for_function("() => document.querySelectorAll('.clip.video').length === 1", timeout=30000)
        await pg.wait_for_function("() => !document.querySelector('[data-testid=cp-keep]')?.disabled")
        await keep.click()
        await saved()
        p = project(pid)
        assert abs(length(pid) - SECS) < 1e-6 and p["captions"]["enabled"], p["captions"]
        caps = pg.get_by_test_id("caption-lane").locator(".cap-item")
        print("caption pieces:", await caps.count())
        assert await caps.count() >= 6
        await caps.nth(2).click()                                            # a caption opens the words
        assert await pg.get_by_role("tab", name="Script", exact=True).get_attribute("aria-selected") == "true"

        # ---- discard leaves no trace
        rev = project(pid)["edit_revision"]
        await ask.fill("make a 10 second highlight reel")
        await ask.press("Enter")
        await keep.wait_for(timeout=60000)
        reel = await pg.locator(".clip.video").last.evaluate("e => parseFloat(e.style.left) + parseFloat(e.style.width)")
        await pg.get_by_test_id("cp-discard").click()
        await pg.wait_for_function("() => document.querySelectorAll('.clip.video').length === 1")
        x0, pps = await fit()
        assert reel < 14 * pps and project(pid)["edit_revision"] == rev, reel

        # ---- the overview: click to jump, drag the window to move along; zoom; track heights
        for _ in range(5):
            await pg.locator("button[title='Zoom in']").click()
        ov = await pg.get_by_test_id("overview").bounding_box()
        await pg.mouse.click(ov["x"] + ov["width"] * 0.8, ov["y"] + 12)
        await pg.wait_for_timeout(200)
        tc = float((await pg.locator(".transport .tc").inner_text()).split(":")[1])
        assert abs(tc - 0.8 * SECS) < 0.3, tc
        left = "() => document.querySelector('.tl-scroll').scrollLeft"
        s1 = await pg.evaluate(left)
        w = await pg.get_by_test_id("overview-window").bounding_box()
        await drag(w["x"] + w["width"] / 2, w["y"] + 12, w["x"] + w["width"] / 2 - ov["width"] * 0.4)
        s2 = await pg.evaluate(left)
        print("overview: scrolled", round(s1), "->", round(s2))
        assert s1 > 100 and s2 < s1 - 100
        await pg.evaluate("() => { document.querySelector('.tl-scroll').scrollLeft = 1e6; }")
        await pg.wait_for_timeout(200)
        await pg.locator("button[title='Fit timeline']").click()             # fit works from anywhere
        await pg.wait_for_timeout(300)
        assert await pg.evaluate(left) == 0 and await pg.locator(".clip.video").count() == 1
        h = [(await pg.locator(".lane.video").first.bounding_box())["height"]]
        for _ in range(2):
            await pg.get_by_test_id("track-size").click()
            h.append((await pg.locator(".lane.video").first.bounding_box())["height"])
        assert len(set(h)) == 3, h
        await pg.get_by_test_id("track-size").click()

        # ---- built-in music
        await pg.get_by_role("tab", name="Music", exact=True).click()
        song = pg.get_by_test_id("builtin-song").nth(2)
        await song.scroll_into_view_if_needed()
        await song.locator(".song-play").click()
        await pg.wait_for_function("() => document.querySelector('.song.on > i') && parseFloat(document.querySelector('.song.on > i').style.width) > 0", timeout=60000)
        await song.get_by_role("button", name="Add").click()
        await pg.get_by_text("Added “").first.wait_for(timeout=60000)
        await saved()
        mus = [t for t in project(pid)["timeline"]["tracks"] if t.get("role") == "music" and t["clips"]]
        print("music on the timeline:", [round(c["source_out"] - c["source_in"], 1) for t in mus for c in t["clips"]])
        assert mus and abs(mus[0]["clips"][0]["source_out"] - mus[0]["clips"][0]["source_in"] - SECS) < 0.1
        await no_overflow("Music tab")
        await pg.screenshot(path=str(TMP / "end.png"))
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
