# The IRIS 5 Hackathon — submission text

Ready to paste. The form is **final once submitted and cannot be edited**, so read it once more
before pressing Submit on the Hackathon page.

- Event: **The IRIS 5 Hackathon** — Sign-Speak Inc.
- Deadline: **2026-12-31 23:59 ET = 2027-01-01 13:59 KST**
- Judged on: impact on the Deaf community 30% · technical implementation 25% · innovation 20% ·
  accessibility and UX 15% · demonstration 10%
- Prizes: $5,000 / $1,500 / $1,000 cash; results around CES 2027 (2027-01-06), no attendance needed.

---

## Project name

**SignTurn**

## Short description (one or two sentences)

A two-way, turn-taking interpreter for one Deaf person and one hearing person in the same room:
sign into the camera and English appears for the hearing person, answer out loud or by typing and
it appears in the same large type for the Deaf person.

## What problem does it solve, and who is it for? (≤ 1000 chars)

Almost every interactive surface — voice assistants, meeting tools, search, a café counter —
expects speech or typing, so an ASL user is left out of the conversation happening in front of
them. An interpreter app usually translates one direction and makes two people pass a phone back
and forth, which breaks eye contact and turn-taking.

SignTurn is for the everyday exchanges that rarely get an interpreter: ordering, a pharmacy
counter, a doctor's reception desk, a building lobby, a class. One browser tab becomes the shared
surface. The Deaf person signs; English appears in large type, and can be spoken aloud for the
hearing person. The hearing person answers by voice or typing; it appears in the same large type.
One explicit turn each means nobody signs over anybody, and the whole exchange stays in a
transcript that can be saved.

(859 characters)

## Which parts are new? (≤ 1000 chars)

Everything in the project is new and was built during the Submission Period, after API access
opened on 2026-12-16. It is not built on any earlier project.

New work includes the turn-taking conversation model (whose turn it is, what happens to a clip when
a translation fails, undo), the camera recorder with format negotiation (MP4 where the browser can,
WebM otherwise) and clip limits, the Sign-Speak client (inline base64 input, 202 + Location job
handling, polling through queued → in_progress → completed, `Retry-After`-aware backoff, error
classification), the confidence banding that marks a shaky turn instead of hiding it, the
two-direction layout that keeps one shared surface, three themes including a high-contrast one, three text sizes,
the sample mode that keeps the flow demonstrable without a key, and the test suite (50 unit tests,
37 browser checks).

(873 characters)

## How is Sign-Speak's technology integrated? (≤ 1000 chars)

The page calls the v1 REST API straight from the browser (CORS is open; a publishable key keeps the secret key off the client).

- `POST /v1/sign/translations` with `{"model":"iris.5.glance","input":{"data":"<base64>","mime_type":"video/webm"},"sign_language":"ase","language":"en"}`: the recorded clip is sent inline, so there is no upload round-trip. The 202 and its `Location` give the job id.
- `GET /v1/sign/translations/{id}` is polled (900 ms, backing off to 3 s, bounded at 150 s) until `completed`; `text`, timed `segments` and the log-base-e `confidence` are used — segments feed the caption file, confidence becomes the "check this" mark.
- Failures are read from the API's error body: `429` honours `Retry-After`, `5xx` and network errors back off and retry, `401` stops and points at the key field, and a failed job keeps the clip so a retry never asks for the same sentence twice.
- `iris.5.glance` is the default model; `iris.5.glimpse` is the fast option.

## Technical verification (≤ 1000 chars)

Source: public repository `github.com/aoi562227/signturn` (MIT). Live prototype: the Pages URL,
free through the judging period.

Run it with `python3 -m http.server 8099` in the folder; no build step, no dependency, no CDN.

Tests, reproducible:
- `node --test tests/` → 50/50. Covers the turn state machine and its guards, the API client against a scripted transport (202 + Location, queued→in_progress→completed, 429 with Retry-After, 401 without retry, timeout, abort, failed job), clip format choice and limits, SRT output, text escaping.
- `python3 scripts/verify_ui.py` → 37/37 in headless Chromium with a synthetic camera and a stand-in API: a real MediaRecorder clip leaves the page as base64 video, the turn returns as text, the hearing reply hands the turn back, a bad key explains itself, a 503 recovers without re-recording, contrast ≥ 4.5:1, no sideways scroll at 390 px.

(908 characters)

---

## Judging criteria → where to look

| Criterion | Weight | Evidence |
| --- | --- | --- |
| Meaningful impact on the Deaf community | 30% | Built around the exchanges where an interpreter is never booked; the Deaf person is the one who leads every turn, and the hearing person adapts to the screen rather than the reverse. The mic never opens while the camera does. |
| Technical implementation | 25% | Real REST integration (inline clip, job polling, error classification), a state machine that survives failures, 50 unit tests, 37 browser checks. |
| Innovation and creativity | 20% | Explicit turn-taking for sign↔speech in one tab, with the camera owned by the signer's turn; confidence shown as a band and a shaky turn marked instead of trusted. |
| Accessibility and UX | 15% | Large type (22/27/33 px), high-contrast theme, 4.5:1+ contrast, keyboard and screen-reader support with a live region, no audio-only signals, no auto-dismissing content. See `ACCESSIBILITY.md`. |
| Demonstration | 10% | `VIDEO_SCRIPT.md`: a 3-minute script that shows a real exchange, including a failure and its retry. |

## Before submitting — the entrant's checklist

1. **Sign in once** at <https://client.sign-speak.com/portal/dashboard> with the Google account
   registered for the hackathon (`aoi562227@gmail.com`). The $100 hackathon credit is added the
   first time that address signs in to the API portal.
2. **Create a key** in the portal (`API keys`). Either a secret key for local use, or a
   **publishable** key with a quota for the deployed demo — paste it into `src/config.js`
   (`publishableKey`), never a secret key.
3. **Deploy**: create the public repository `signturn` and push `main`, then turn on GitHub Pages
   (Settings → Pages → Deploy from a branch → `main` / root). The demo URL is then
   `https://aoi562227.github.io/signturn/`.
4. **Record the demo** with `VIDEO_SCRIPT.md` (English, ≤ 3 minutes, YouTube unlisted is fine).
   Use a real signed sentence — your own signing, with your consent, is what the rules ask for.
5. **Check the prototype link opens signed-out**, in a private window, and that the camera prompt
   appears when you tap Sign.
6. **Submit** on <https://www.sign-speak.com/hackathon>. Name, short description, the three text
   answers above, prototype link, video link, integration explanation, technical verification.
   One entry per person and it cannot be edited afterwards.

## 규정 확인 (2026-12-18, 원문 기준)

- 자격: 만 18세 이상 개인 또는 팀. 제외 지역은 브라질·크림반도·쿠바·이란·북한·러시아뿐 — **한국 거주 가능**.
- AI 도구 사용 금지 조항 없음. 제3자 코드·데이터는 각 라이선스에 따라 사용(Inter 폰트 OFL, 나머지는 자체 작성).
- 작품 소유권은 참가자에게 남고, 주최측은 이름·아이디어·설명·스크린샷을 홍보에 쓸 수 있는 비독점 라이선스만 갖는다(소스코드·얼굴 영상 제외).
- 작품에 쓰인 ASL 영상은 **그 사람의 동의**가 필요하다 → 데모 영상은 본인(또는 동의한 사람)의 수어로 촬영할 것.
- 제출물: 작동 프로토타입(2027-01-05까지 무료 접근) · 3분 이내 영상(YouTube/Vimeo) · 설명 · API 통합 설명 · 기술 검증 1종.
