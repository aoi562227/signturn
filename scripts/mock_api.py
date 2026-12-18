#!/usr/bin/env python3
"""A stand-in for the Sign-Speak API, for the end-to-end test.

It speaks the three endpoints this app uses, in the shapes the documentation
gives, including the parts that are easy to get wrong in a client: 202 with a
Location header, a job that is `queued` before it is `in_progress`, log base e
confidences, Retry-After on 429, and 401 for a bad key.

    python3 scripts/mock_api.py --port 8100

It is a test double, not a re-implementation: no model, no video is looked at.
"""
from __future__ import annotations

import argparse
import json
import random
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

# Each job moves through these on successive polls, like the real service.
STAGES = ["queued", "queued", "in_progress", "completed"]

SAMPLE = {
    "text": "Hello there. This is a test turn.",
    "segments": [
        {"start": 0.0, "end": 1.4, "text": "Hello there.", "confidence": -0.21},
        {"start": 1.4, "end": 3.2, "text": "This is a test turn.", "confidence": -0.34},
    ],
}

jobs: dict[str, dict] = {}
seen_keys: set[str] = set()
flaky_failed: dict[str, int] = {}


def _json(handler: BaseHTTPRequestHandler, status: int, payload: dict, extra_headers: dict | None = None) -> None:
    body = json.dumps(payload).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Access-Control-Allow-Origin", "*")
    handler.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key")
    handler.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    handler.send_header("Access-Control-Expose-Headers", "Location, Retry-After")
    for k, v in (extra_headers or {}).items():
        handler.send_header(k, v)
    handler.end_headers()
    handler.wfile.write(body)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:  # keep the test output readable
        pass

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()

    def _key(self) -> str:
        auth = self.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            return auth[7:].strip()
        return self.headers.get("X-API-Key", "").strip()

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path == "/health":
            return _json(self, 200, {"ok": True, "jobs": len(jobs)})
        if path == "/__test/jobs":
            return _json(self, 200, {"jobs": [{k: v for k, v in j.items() if k != "polls"} for j in jobs.values()]})
        key = self._key()
        if not key:
            return _json(self, 401, {"error": {"code": "missing_api_key", "message": "No key sent."}})
        if key == "bad_key":
            return _json(self, 401, {"error": {"code": "invalid_api_key", "message": "That key is not valid."}})
        if path == "/v1/models":
            return _json(self, 200, {"data": [{"id": "iris.5.glance"}, {"id": "iris.5.glimpse"}]})
        if path.startswith("/v1/sign/translations/"):
            job_id = path.rsplit("/", 1)[-1]
            job = jobs.get(job_id)
            if not job:
                return _json(self, 404, {"error": {"code": "not_found", "message": "No such job."}})
            stage = STAGES[min(job["polls"], len(STAGES) - 1)]
            job["polls"] += 1
            body = {"id": job_id, "object": "sign.translation", "status": stage, "model": job["model"]}
            if stage == "completed":
                body.update(SAMPLE)
            return _json(self, 200, body)
        return _json(self, 404, {"error": {"code": "not_found", "message": "Unknown path."}})

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        length = int(self.headers.get("Content-Length", "0") or 0)
        raw = self.rfile.read(length) if length else b""
        key = self._key()
        if path != "/v1/sign/translations":
            return _json(self, 404, {"error": {"code": "not_found", "message": "Unknown path."}})
        if not key:
            return _json(self, 401, {"error": {"code": "missing_api_key", "message": "No key sent."}})
        if key == "bad_key":
            return _json(self, 401, {"error": {"code": "invalid_api_key", "message": "That key is not valid."}})
        if key == "empty_credit":
            return _json(self, 402, {"error": {"code": "insufficient_credits", "message": "No credit left."}})

        # A key that fails its first attempt, so the page's retry path is exercised.
        if key == "flaky" and flaky_failed.get(key, 0) < 1:
            flaky_failed[key] = flaky_failed.get(key, 0) + 1
            return _json(self, 503, {"error": {"code": "server_error", "message": "Try again."}},
                         {"Retry-After": "0"})

        try:
            body = json.loads(raw or b"{}")
        except json.JSONDecodeError:
            return _json(self, 400, {"error": {"code": "bad_request", "message": "Body is not JSON."}})

        inp = body.get("input") or {}
        data = inp.get("data") or ""
        if not (data or inp.get("file_id") or inp.get("url")):
            return _json(self, 400, {"error": {"code": "bad_request", "message": "One input is required."}})
        if len(data) < 100:
            return _json(self, 422, {"error": {"code": "unsupported_media", "message": "That clip is too small to read."}})

        seen_keys.add(key)
        job_id = f"slrtx_{random.randint(10**6, 10**7)}"
        jobs[job_id] = {
            "id": job_id,
            "model": body.get("model", "iris.5.glance"),
            "polls": 0,
            "bytes": len(data),
            "mime_type": inp.get("mime_type"),
            "idempotency_key": self.headers.get("Idempotency-Key"),
            "created": time.time(),
        }
        return _json(self, 202, {"id": job_id, "object": "sign.translation", "status": "queued"},
                     {"Location": f"/v1/sign/translations/{job_id}"})


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8100)
    args = ap.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"mock Sign-Speak API on http://127.0.0.1:{args.port}/v1", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
