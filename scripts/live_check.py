#!/usr/bin/env python3
"""One real request against api.sign-speak.com through the actual page.

Not part of the test suite: it spends hackathon credit, so it runs by hand.
It uses the synthetic camera, which means the *content* of the result is
meaningless — what it establishes is that the page's request, polling, parsing
and rendering work against the live service.
"""
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path("/workspace/project/signturn")
KEY = sys.argv[1] if len(sys.argv) > 1 else ""
PORT = 8181

if not KEY:
    print("usage: live_check.py <publishable key>")
    sys.exit(2)

web = subprocess.Popen(
    [sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1", "--directory", str(ROOT)],
    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
)
time.sleep(1.2)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=[
            "--no-sandbox",
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            f"--use-file-for-fake-video-capture={ROOT / '.verify' / 'fake-camera.y4m'}",
        ])
        ctx = b.new_context(viewport={"width": 1280, "height": 900}, permissions=["camera"])
        pg = ctx.new_page()
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(f"http://127.0.0.1:{PORT}/", wait_until="load")
        pg.evaluate(
            """(key) => localStorage.setItem('signturn.settings.v1', JSON.stringify(
                 {apiKey: key, model: 'iris.5.glimpse', voice: false, textSize: '2', theme: 'light'}))""",
            KEY,
        )
        pg.reload(wait_until="load")
        pg.wait_for_timeout(300)
        pg.click("#startBtn")
        pg.wait_for_timeout(1200)
        pg.click("#signBtn")
        pg.wait_for_timeout(6000)
        pg.click("#signBtn")
        print("stopped; waiting for the service…")
        deadline = time.time() + 240
        while time.time() < deadline:
            if pg.locator(".turn .turn-text").count():
                break
            if pg.locator("#errorCard").is_visible():
                break
            pg.wait_for_timeout(1000)
        state = pg.evaluate(
            """() => ({
                 thinking: !document.getElementById('thinking').hidden,
                 thinkingText: document.getElementById('thinkingText').textContent,
                 error: document.getElementById('errorCard').hidden ? null
                        : document.getElementById('errorText').textContent,
                 errorHint: document.getElementById('errorHint').textContent,
                 turns: Array.from(document.querySelectorAll('.turn')).map(t => ({
                    who: t.getAttribute('data-who'),
                    text: t.querySelector('.turn-text').innerText,
                    tags: Array.from(t.querySelectorAll('.tag')).map(x => x.textContent),
                 })),
               })"""
        )
        pg.screenshot(path=str(ROOT / "screenshots" / "11-live-api.png"), full_page=True)
        print(json.dumps({"state": state, "pageerrors": errors}, ensure_ascii=False, indent=2))
        b.close()
finally:
    web.terminate()
