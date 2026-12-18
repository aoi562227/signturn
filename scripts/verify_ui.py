#!/usr/bin/env python3
"""End-to-end check of SignTurn in a real browser engine.

It serves the site, runs a stand-in for the Sign-Speak API, gives Chromium a
synthetic camera, and then drives the page the way two people would: record a
turn, read the result, answer, undo, save, break things on purpose.

    python3 scripts/verify_ui.py            # 30 checks + screenshots
    python3 scripts/verify_ui.py --headed   # watch it happen

Requires: playwright (python), a chromium build, ffmpeg.
"""
from __future__ import annotations

import argparse
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
TMP = ROOT / ".verify"

results: list[tuple[bool, str, str]] = []


def check(name: str, ok: bool, detail: str = "") -> bool:
    results.append((bool(ok), name, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f"  — {detail}" if detail and not ok else ""))
    return bool(ok)


def free_port(start: int) -> int:
    for port in range(start, start + 40):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    raise RuntimeError("no free port")


def wait_http(url: str, timeout: float = 20) -> bool:
    end = time.time() + timeout
    while time.time() < end:
        try:
            with urllib.request.urlopen(url, timeout=1) as r:
                if r.status < 500:
                    return True
        except Exception:
            time.sleep(0.15)
    return False


def make_fake_video(path: Path) -> bool:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return False
    cmd = [
        ffmpeg, "-y", "-loglevel", "error",
        "-f", "lavfi", "-i", "testsrc=size=640x480:rate=15",
        "-t", "6", "-pix_fmt", "yuv420p", str(path),
    ]
    return subprocess.run(cmd, capture_output=True).returncode == 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--headed", action="store_true")
    args = ap.parse_args()

    from playwright.sync_api import sync_playwright, expect  # imported here so --help works without it

    SHOTS.mkdir(exist_ok=True)
    TMP.mkdir(exist_ok=True)
    api_port = free_port(8110)
    web_port = free_port(8160)

    api = subprocess.Popen(
        [sys.executable, str(ROOT / "scripts" / "mock_api.py"), "--port", str(api_port)],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    web = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(web_port), "--bind", "127.0.0.1", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    api_url = f"http://127.0.0.1:{api_port}/v1"
    site = f"http://127.0.0.1:{web_port}/"

    try:
        if not wait_http(f"http://127.0.0.1:{api_port}/health"):
            print("mock API did not start")
            return 1
        if not wait_http(site):
            print("static server did not start")
            return 1

        video = TMP / "fake-camera.y4m"
        has_video = make_fake_video(video)

        with sync_playwright() as p:
            launch_args = [
                "--use-fake-device-for-media-stream",
                "--use-fake-ui-for-media-stream",
                "--autoplay-policy=no-user-gesture-required",
                "--no-sandbox",
            ]
            if has_video:
                launch_args.append(f"--use-file-for-fake-video-capture={video}")
            browser = p.chromium.launch(headless=not args.headed, args=launch_args)
            context = browser.new_context(
                viewport={"width": 1280, "height": 900},
                permissions=["camera", "microphone"],
                accept_downloads=True,
            )
            page = context.new_page()

            console_errors: list[str] = []
            page.on("console", lambda m: console_errors.append(m.text)
                    if m.type == "error" and "Failed to load resource" not in m.text else None)
            page.on("pageerror", lambda e: console_errors.append(str(e)))

            def go(fresh: bool = False) -> None:
                page.goto(site + f"?api={api_url}&nokey=1", wait_until="load")
                if fresh:
                    page.evaluate("localStorage.clear()")
                    page.goto(site + f"?api={api_url}&nokey=1", wait_until="load")

            def end_conversation() -> None:
                if page.locator("#convScreen").is_visible():
                    page.click("#endBtn")
                    page.wait_for_timeout(250)

            def set_key(key: str) -> None:
                page.click("#settingsBtn")
                page.fill("#keyInput", key)
                page.click("#keySave")
                page.click("#settings .sheet-head button")
                page.wait_for_timeout(150)

            def record_turn(ms: int = 1300) -> None:
                page.click("#signBtn")
                page.wait_for_timeout(600)
                page.wait_for_timeout(ms)
                page.click("#signBtn")

            def turns() -> list[str]:
                return page.locator(".turn .turn-text").all_inner_texts()

            # ── 1. the page as a first-time visitor sees it ──────────────
            go(fresh=True)
            page.wait_for_timeout(300)
            page.screenshot(path=str(SHOTS / "01-start.png"), full_page=True)
            check("page loads with no console error", not console_errors, "; ".join(console_errors[:2]))
            check("title says what the app does", "SignTurn" in page.title(), page.title())
            check("start screen is the first thing shown",
                  page.locator("#startScreen").is_visible() and not page.locator("#convScreen").is_visible())
            check("start screen states the two directions",
                  "Deaf" in page.inner_text("#startScreen") and "hearing" in page.inner_text("#startScreen"))
            check("sample mode is announced before any key exists",
                  page.locator("#modeChip").is_visible() and "Sample" in page.inner_text("#modeChip"))

            # ── 2. the sample conversation ───────────────────────────────
            page.click("#sampleBtn")
            page.wait_for_timeout(400)
            page.screenshot(path=str(SHOTS / "02-sample-conversation.png"), full_page=True)
            check("sample conversation fills both sides", len(turns()) == 7, f"{len(turns())} turns")
            check("sample turns are labelled as samples", page.locator(".tag.sample").count() == 7,
                  str(page.locator(".tag.sample").count()))
            check("transcript reads newest last", "I'm Deaf" in turns()[0] and "two waters" in turns()[-1])
            check("after a Deaf turn the turn bar hands it to the hearing person",
                  page.locator("#turnbar").get_attribute("data-who") == "hearing",
                  page.inner_text("#turnbarText"))

            # ── 3. settings ──────────────────────────────────────────────
            page.click("#settingsBtn")
            page.screenshot(path=str(SHOTS / "03-settings.png"))
            page.click("[data-theme='contrast']")
            check("high-contrast theme applies at once",
                  page.evaluate("document.documentElement.dataset.theme") == "contrast")
            page.click("[data-size='3']")
            big = page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--turn-size').trim()")
            check("text size changes the transcript type", big == "33px", big)
            page.click("#settings .sheet-head button")
            page.wait_for_timeout(150)
            page.reload(wait_until="load")
            page.wait_for_timeout(250)
            check("appearance choices survive a reload",
                  page.evaluate("document.documentElement.dataset.theme") == "contrast")
            page.evaluate("localStorage.clear()")
            go()

            # ── 4. a live turn against the API ───────────────────────────
            set_key("test_key")
            check("a saved key switches the page out of sample mode",
                  not page.locator("#modeChip").is_visible())
            page.click("#startBtn")
            page.wait_for_timeout(900)
            check("camera opens for the signer's turn", page.locator("#cameraBox").evaluate("el => el.classList.contains('is-on')"))
            page.click("#signBtn")
            page.wait_for_timeout(700)
            check("recording starts and the timer runs",
                  page.locator("#recBadge").is_visible() and "0:00" != page.inner_text("#recTime"))
            page.screenshot(path=str(SHOTS / "04-recording.png"))
            page.wait_for_timeout(900)
            page.click("#signBtn")
            page.wait_for_selector(".turn .turn-text", timeout=25000)
            page.wait_for_timeout(400)
            page.screenshot(path=str(SHOTS / "05-live-turn.png"), full_page=True)
            check("the recorded turn comes back as text", any("Hello there" in t for t in turns()), str(turns()))
            check("the turn is not labelled as a sample", page.locator(".tag.sample").count() == 0)
            with urllib.request.urlopen(f"http://127.0.0.1:{api_port}/__test/jobs") as r:
                import json as _json
                jobs = _json.load(r)["jobs"]
            check("the clip really left the browser as video", bool(jobs) and jobs[-1]["bytes"] > 2000,
                  str(jobs[-1]["bytes"]) + " base64 chars" if jobs else "no job")
            check("the clip is sent with its media type",
                  bool(jobs) and str(jobs[-1]["mime_type"]).startswith("video/"), str(jobs[-1]["mime_type"]) if jobs else "")
            check("the turn bar moves to the hearing person", page.locator("#turnbar").get_attribute("data-who") == "hearing")
            check("the camera closes once the turn is over",
                  not page.locator("#cameraBox").evaluate("el => el.classList.contains('is-on')"))
            check("the new turn is announced to a screen reader",
                  "Hello there" in page.inner_text("#announcer"))

            # ── 5. the hearing person answers ────────────────────────────
            page.fill("#typeInput", "<img src=x onerror=alert(1)>")
            page.press("#typeInput", "Enter")
            page.wait_for_timeout(250)
            check("typed markup is shown as text, not run",
                  page.locator(".turn .turn-text img").count() == 0
                  and "<img src=x" in page.locator(".turn .turn-text").last.inner_text())
            page.click("#undoBtn")
            page.wait_for_timeout(200)

            page.fill("#typeInput", "Of course, come this way.")
            page.press("#typeInput", "Enter")
            page.wait_for_timeout(300)
            check("a typed reply becomes a turn", turns()[-1].strip() == "Of course, come this way.")
            check("the turn comes back to the signer", page.locator("#turnbar").get_attribute("data-who") == "deaf")
            page.screenshot(path=str(SHOTS / "06-two-way.png"), full_page=True)

            # ── 6. undo and save ─────────────────────────────────────────
            before = len(turns())
            page.click("#undoBtn")
            page.wait_for_timeout(200)
            check("undo removes the last turn", len(turns()) == before - 1, f"{before} → {len(turns())}")
            with page.expect_download(timeout=8000) as dl:
                page.click("#saveBtn")
            download = dl.value
            saved = download.path()
            text = Path(saved).read_text(encoding="utf-8") if saved else ""
            check("the transcript saves as a readable text file",
                  "Hello there" in text and "Deaf signer" in text, download.suggested_filename)

            # ── 7. failures the person can act on ────────────────────────
            end_conversation()
            set_key("bad_key")
            page.click("#startBtn")
            page.wait_for_timeout(700)
            record_turn(1100)
            page.wait_for_selector("#errorCard:not([hidden])", timeout=25000)
            page.screenshot(path=str(SHOTS / "07-error-bad-key.png"), full_page=True)
            check("a refused key explains itself",
                  "Settings" in page.inner_text("#errorHint") or "key" in page.inner_text("#errorText").lower(),
                  page.inner_text("#errorHint"))
            check("a failed turn offers a retry", page.locator("#retryBtn").is_visible())

            end_conversation()
            set_key("flaky")
            page.click("#startBtn")
            page.wait_for_timeout(700)
            record_turn(1100)
            page.wait_for_selector("#errorCard:not([hidden])", timeout=25000)
            check("a service hiccup lands on the retry card", page.locator("#errorCard").is_visible())
            page.click("#retryBtn")
            page.wait_for_selector(".turn .turn-text", timeout=30000)
            page.wait_for_timeout(300)
            check("trying again finishes the turn without re-recording",
                  any("Hello there" in t for t in turns()), str(turns()))

            # ── 8. no key at all ─────────────────────────────────────────
            end_conversation()
            page.click("#settingsBtn")
            page.click("#keyClear")
            page.click("#settings .sheet-head button")
            page.click("#startBtn")
            page.wait_for_timeout(700)
            record_turn(1100)
            page.wait_for_selector(".turn .turn-text", timeout=20000)
            page.wait_for_timeout(300)
            check("without a key the page still demonstrates the flow, labelled",
                  page.locator(".tag.sample").count() == 1 and page.locator("#modeChip").is_visible())
            page.screenshot(path=str(SHOTS / "08-sample-mode-turn.png"), full_page=True)

            # ── 9. phone width and reading comfort ───────────────────────
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(400)
            page.screenshot(path=str(SHOTS / "09-phone.png"), full_page=True)
            overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            check("nothing pushes the page sideways on a phone", overflow <= 1, f"{overflow}px")
            end_conversation()
            page.click("#sampleBtn")
            page.wait_for_timeout(400)
            page.evaluate("document.querySelector('.transcript').scrollTop = 0")
            contrast = page.evaluate(
                """() => {
                  const el = document.querySelector('.turn .turn-text');
                  const cs = getComputedStyle(el);
                  const parse = (c) => c.match(/\\d+(\\.\\d+)?/g).slice(0,3).map(Number);
                  const lum = (rgb) => {
                    const [r,g,b] = rgb.map(v => { v/=255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); });
                    return 0.2126*r + 0.7152*g + 0.0722*b;
                  };
                  let node = el, bg = 'rgba(0, 0, 0, 0)';
                  while (node) {
                    const c = getComputedStyle(node).backgroundColor;
                    if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') { bg = c; break; }
                    node = node.parentElement;
                  }
                  const l1 = lum(parse(cs.color)), l2 = lum(parse(bg));
                  const ratio = (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05);
                  return { ratio: Math.round(ratio*100)/100, color: cs.color, bg, size: cs.fontSize };
                }"""
            )
            check("transcript text clears 4.5:1 against its background", contrast["ratio"] >= 4.5, str(contrast))
            check("transcript text is large enough to read across a table",
                  float(contrast["size"].replace("px", "")) >= 22, contrast["size"])
            names = page.evaluate(
                """() => Array.from(document.querySelectorAll('button, input, select'))
                    .filter(el => el.offsetParent !== null)
                    .map(el => ({
                      tag: el.tagName.toLowerCase(),
                      name: (el.getAttribute('aria-label') || el.innerText || el.value
                             || (el.labels && el.labels[0] && el.labels[0].innerText) || el.placeholder || '').trim().slice(0, 40),
                      hidden: el.type === 'checkbox' ? false : false,
                    }))
                    .filter(x => !x.name)"""
            )
            check("every visible control has a name a screen reader can read", len(names) == 0, str(names))

            page.click("#settingsBtn")
            page.click("[data-theme='light']")
            page.click("[data-size='2']")
            page.click("#settings .sheet-head button")
            page.wait_for_timeout(200)
            page.screenshot(path=str(SHOTS / "10-phone-light.png"), full_page=True)

            check("no console error during the whole run", not console_errors, "; ".join(console_errors[:3]))

            browser.close()
    finally:
        for proc in (web, api):
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()

    passed = sum(1 for ok, _, _ in results if ok)
    total = len(results)
    print(f"\n{passed}/{total} checks passed")
    if passed != total:
        print("\nfailed:")
        for ok, name, detail in results:
            if not ok:
                print(f"  - {name}: {detail}")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
