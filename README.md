# SignTurn

**A two-way, turn-taking interpreter for one Deaf person and one hearing person, in a single browser tab.**

SignTurn is built for the moment two people are standing in front of each other and only one of
them signs. The Deaf person signs into the camera; the American Sign Language is turned into
English by [Sign-Speak](https://www.sign-speak.com/) and shown in large type — and spoken aloud if
you want the hearing person to listen instead of read. The hearing person answers out loud or by
typing, and their words appear in the same large type for the Deaf person.

No account, no install, no app store: one page, one camera, one clear turn at a time.

> Built for **The IRIS 5 Hackathon** (Sign-Speak, $7,500 in cash prizes, submissions close
> 2026-12-31 23:59 ET = 2027-01-01 13:59 KST).

---

## Why it is built this way

| The problem | What SignTurn does instead |
| --- | --- |
| Voice assistants, meeting tools and search all expect speech or typing, so a Deaf ASL user is left out of the conversation in the room. | The screen becomes the shared surface: the signing side is read, the speaking side is read, both in the same type size. |
| Interpreter apps usually translate one direction, and the two people have to pass a phone back and forth. | One tab, two directions, one explicit turn each: the camera belongs to the signer's turn, the microphone to the hearing person's. |
| Live captions interrupt each other when two people talk at once. | The turn is explicit, so nobody signs over anybody, and every turn stays in the transcript. |
| Machine output is presented as if it were certain. | Every signed turn carries a confidence band; a low one is marked **check this** rather than silently trusted. |

The camera is on only during the signer's turn and closes before the microphone opens. The
hearing person's speech is transcribed in the browser and never sent anywhere. Only the clip the
Deaf person chose to record goes to Sign-Speak.

## Run it

```bash
cd project/signturn
python3 -m http.server 8099
# open http://127.0.0.1:8099/
```

The page opens in **Sample mode** when it has no API key: recording, turn-taking and the whole
layout work, and the translation shown is a written sample, labelled `SAMPLE` on every card.

To use the live engine, paste a Sign-Speak key into **Settings**. It is kept in this browser's
`localStorage` and sent only to `api.sign-speak.com`. In a deployment, put a **publishable** key
(`s8k_pk_…`, capped by a quota in the portal) in `src/config.js` instead — a publishable key is
meant to be public; a secret key is not.

## How a turn works

```
Deaf person taps Sign
  └─ getUserMedia → MediaRecorder (MP4 if the browser can, else WebM), 20 s cap
  └─ stop → the clip is base64-encoded in the page (inline input, ≤ 100 MB)
       └─ POST /v1/sign/translations   {model: iris.5.glance, input:{data, mime_type}}
            → 202 queued (+ Location)
       └─ GET /v1/sign/translations/{id}   polled while queued → in_progress → completed
            → text + timed segments + log-base-e confidence
  └─ transcript card in large type, optional speech synthesis for the hearing person
Hearing person speaks (Web Speech API) or types
  └─ transcript card in the same large type, turn returns to the signer
```

Failure handling is part of the design, because a conversation cannot stop for a spinner:
`429` waits out `Retry-After`, `5xx` and network errors back off and retry, `401` stops
immediately and points at Settings, and a failed turn **keeps the recorded clip** so "Try again"
never asks the person to sign it twice.

## Code map

```
index.html              the page
app.css                 themes (light / dark / high contrast), text sizes, mobile layout
src/app.js              camera, microphone, DOM — no business rules
src/config.js           API base, publishable key, default model
src/core/session.js     whose turn it is: the state machine and the transcript
src/core/signspeak.js   the API client: request shape, polling, error classification, backoff
src/core/recorder.js    format choice, clip limits, base64
src/core/format.js      clock, confidence bands, SRT, speakable text
src/core/demo.js        the written sample conversation
tests/                  unit tests for every core module (node --test)
scripts/mock_api.py     a stand-in for the API, so the UI can be tested without credit
scripts/verify_ui.py    37 end-to-end checks in a real Chromium with a synthetic camera
```

## Tests

```bash
# unit tests — the rules, with no browser
node --test tests/                 # 50 tests

# end-to-end — the page, a synthetic camera, and a fake API
python3 -m pip install playwright && python3 -m playwright install chromium
python3 scripts/verify_ui.py       # 37 checks, writes screenshots/
```

`scripts/verify_ui.py` starts `scripts/mock_api.py` and a static server itself, points the page at
the fake API with `?api=…`, gives Chromium a fake camera (`--use-file-for-fake-video-capture`), and
then uses the page the way two people would: record a turn, read it, answer, undo, save the
transcript, refuse a bad key, recover from a 503. It also checks contrast, text size, names for
screen readers, and that a 390 px viewport does not scroll sideways.

## What is verified, and what is not

Verified here:
- 50/50 unit tests (`node --test tests/`).
- 37/37 browser checks, including a real `MediaRecorder` clip leaving the page as base64 video.
- The real API answers `POST /v1/sign/translations` without a key with
  `401 {"error":{"code":"missing_api_key"}}`, and answers a CORS preflight from a browser origin
  with `access-control-allow-origin: *` — so the page's request shape and its cross-origin path
  are the real ones.

Not verified here: a **live recognition result**. That needs a Sign-Speak key, which is issued to
the registered entrant's account (see `SUBMISSION.md`). Until a key is in place, the page is
honest about it: every translation it shows without one is labelled `SAMPLE`.

## Limits, stated plainly

- **ASL → English only.** That is what IRIS 5 reads. Other sign languages need a model for them.
- **Turn-based, not simultaneous.** A turn is a sentence or two, up to 20 seconds. The REST
  translation returns in seconds; the service's real-time WebRTC mode (≈1.9 s to final caption
  with `iris.5.glance`) is the natural next step and is described below.
- **Speech input uses the browser's speech recognition**, which Chromium implements and Firefox
  does not; where it is missing the page says so and typing is the same flow.
- **The model misreads.** Personal sign names, very slow or over-enunciated signing, and unusual
  regional signs are known weak spots of the service. Confidence is shown, low confidence is
  marked, and nothing claims to be a certified interpretation.

## Next: live captioning over WebRTC

The API can stream a camera over WebRTC (`POST /realtime/calls`) and return text while the person
signs, which removes the "stop to translate" pause. Doing it from a static page needs one small
server step: minting a short-lived client secret with `POST /realtime/client_secrets`, because the
secret key must never reach the browser. A publishable key can make that call, so a tiny function
(Cloudflare Worker or a Vercel route) plus the existing page would be enough. It is deliberately
not shipped yet: this build has no way to test a WebRTC session honestly, and an untested live
path in the submission would be a claim, not a feature.

## Privacy

- Camera: opened per turn, closed when the turn ends.
- Microphone: only while the hearing person holds the mic button; transcribed in the browser.
- Sign-Speak receives the signed clip and a model name. Nothing else.
- No analytics, no third-party scripts, no CDN — the font, styles and scripts are served from this
  repository.
- A saved API key lives in this browser's `localStorage` and can be removed in Settings.

## Licence

MIT for the code in this folder. The Inter typeface in `assets/` is under the SIL Open Font
License 1.1.
