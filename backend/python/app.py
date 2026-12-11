#!/usr/bin/env python3
"""VaaniSign ML service (Python, stdlib only) — internal half of the backend.

ONE backend, two parts running together:
  Go     (../go, port 8000) = public API + static server; proxies /api/ml/*
  Python (this file, port 8001) = ML service; WLASL dataset + ASL model
                                  training live here (see wlasl/)

Also serves the sign APIs directly for local debugging.
Usage:  python3 backend/python/app.py        (PORT env, default 8001)
"""

import json
import mimetypes
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

REPO_ROOT = Path(__file__).resolve().parents[2]
ASSETS_JSON = REPO_ROOT / "js" / "isl-assets.json"

with ASSETS_JSON.open(encoding="utf-8") as fh:
    ASSETS = json.load(fh)
LEXICON = ASSETS.get("lexicon", {})
FINGERSPELLING = ASSETS.get("fingerspelling", {})

WLASL_DIR = Path(__file__).resolve().parent / "wlasl"
WLASL_DATA = WLASL_DIR / "data"


def wlasl_status():
    """Report whether the WLASL dataset is present locally (never in git)."""
    meta = None
    for name in ("WLASL_v0.3.json", "WLASL_v0.2.json", "WLASL_v0.1.json"):
        cand = WLASL_DATA / name
        if cand.is_file():
            meta = cand
            break
    videos_dir = WLASL_DATA / "videos"
    video_count = (
        sum(1 for _ in videos_dir.rglob("*.mp4")) if videos_dir.is_dir() else 0
    )
    status = {
        "dataset": "WLASL (Word-Level American Sign Language)",
        "language": "ASL",
        "present": meta is not None,
        "metadata_file": meta.name if meta else None,
        "videos_present": video_count,
        "glosses": None,
        "samples": None,
        "licence": "C-UDA — academic/non-commercial use only",
        "how_to_get": "python3 backend/python/wlasl/download_dataset.py",
    }
    if meta is not None:
        try:
            entries = json.loads(meta.read_text(encoding="utf-8"))
            status["glosses"] = len(entries)
            status["samples"] = sum(len(e.get("instances", [])) for e in entries)
        except Exception:
            pass
    return status


MIME_OVERRIDES = {
    ".glb": "model/gltf-binary",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json",
    ".png": "image/png",
    ".html": "text/html; charset=utf-8",
}


def translate(text):
    """Simple word -> gloss mapping.

    Uppercase words are matched against lexicon keys, including hyphen
    variants (e.g. "thank you" -> THANK-YOU). Unknown words are
    fingerspelled letter by letter using the fingerspelling poses.
    """
    words = re.findall(r"[A-Za-z0-9']+", text.upper())
    glosses = []
    i = 0
    while i < len(words):
        # Try two-word hyphenated gloss first (THANK-YOU, EXCUSE-ME, ...).
        if i + 1 < len(words):
            pair = f"{words[i]}-{words[i + 1]}"
            if pair in LEXICON:
                glosses.append(pair)
                i += 2
                continue
        word = words[i]
        if word in LEXICON:
            glosses.append(word)
        else:
            glosses.extend(ch for ch in word if ch in FINGERSPELLING)
        i += 1
    return glosses


class Handler(BaseHTTPRequestHandler):
    server_version = "VaaniSignPython/1.0"

    def log_message(self, fmt, *args):  # keep stdout clean
        pass

    # -- helpers ---------------------------------------------------------
    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def serve_static(self, url_path):
        rel = unquote(url_path).lstrip("/")
        if rel == "":
            rel = "index.html"
        target = (REPO_ROOT / rel).resolve()
        # Path traversal protection: must stay inside the repo root.
        if REPO_ROOT not in target.parents and target != REPO_ROOT:
            return self.send_json(403, {"error": "forbidden"})
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            return self.send_json(404, {"error": "not found", "path": url_path})
        ctype = MIME_OVERRIDES.get(
            target.suffix.lower(),
            mimetypes.guess_type(target.name)[0] or "application/octet-stream",
        )
        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    # -- routing ---------------------------------------------------------
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/api/health":
            return self.send_json(200, {"status": "ok", "backend": "python"})
        if path == "/api/ml/health":
            return self.send_json(200, {
                "status": "ok", "service": "python-ml",
                "dataset": "WLASL", "language": "ASL",
            })
        if path == "/api/ml/dataset":
            return self.send_json(200, wlasl_status())
        if path == "/api/signs":
            return self.send_json(200, {
                "glosses": sorted(LEXICON),
                "fingerspelling": sorted(FINGERSPELLING),
                "counts": {
                    "lexicon": len(LEXICON),
                    "fingerspelling": len(FINGERSPELLING),
                    "total": len(LEXICON) + len(FINGERSPELLING),
                },
            })
        if path.startswith("/api/signs/"):
            gloss = unquote(path[len("/api/signs/"):]).upper()
            if gloss in LEXICON:
                return self.send_json(200, {"gloss": gloss, "pose": LEXICON[gloss]})
            if gloss in FINGERSPELLING:
                return self.send_json(
                    200, {"gloss": gloss, "pose": FINGERSPELLING[gloss]})
            return self.send_json(404, {"error": "unknown gloss", "gloss": gloss})
        if path == "/api/translate":
            text = parse_qs(parsed.query).get("text", [""])[0]
            return self.send_json(200, {"text": text, "glosses": translate(text)})
        if path.startswith("/api/"):
            return self.send_json(404, {"error": "unknown api route", "path": path})
        return self.serve_static(path)

    do_HEAD = do_GET


def main():
    port = int(os.environ.get("PORT", "8001"))
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    print(f"VaaniSign Python ML service on http://0.0.0.0:{port} (root: {REPO_ROOT})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
