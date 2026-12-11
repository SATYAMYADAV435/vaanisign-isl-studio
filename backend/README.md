# VaaniSign Backend — one backend, Python + Go together

Not two alternatives: **one backend system** with two parts that run
together. Go is the public face; Python is the ML brain. The model
direction is **ASL**, trained on the **WLASL** dataset inside Python.

```
Browser (frontend: JS + Three.js avatar, unchanged)
        │
        ▼
Go backend  :8000   ── serves frontend + /api/signs, /api/translate
        │  proxies /api/ml/*
        ▼
Python ML   :8001   ── /api/ml/health, /api/ml/dataset
        │
        ▼
WLASL dataset + ASL training   (backend/python/wlasl/)
```

| Part | Tech | Role |
|---|---|---|
| `backend/go/main.go` | Go, stdlib only | Public API + static server (port 8000), reverse-proxies `/api/ml/*` to Python |
| `backend/python/app.py` | Python 3, stdlib only | Internal ML service (port 8001): ML endpoints + sign APIs for debugging |
| `backend/python/wlasl/` | Python | WLASL (ASL) dataset download, pose extraction, training scaffold |

Frontend stays JavaScript — the 3D avatar, grammar and webcam run in the
browser and cannot be Python/Go. Sign pose data still comes from
`js/isl-assets.json` (209 glosses + 36 fingerspelling) until the ASL
model replaces it.

## Run (both, together)

From the repo root, two terminals:

```bash
# Terminal 1 — Python ML service (internal, port 8001)
python3 backend/python/app.py

# Terminal 2 — Go backend (public, port 8000)
go run ./backend/go
```

Then open <http://localhost:8000>.

Env vars: `PORT` (each service), `PYTHON_BACKEND_URL`
(Go → Python, default `http://127.0.0.1:8001`), `VAANISIGN_ROOT`
(Go repo root if not run from repo root).

## API

| Method | Route | Served by | Description |
|---|---|---|---|
| GET | `/api/health` | Go | `{"status":"ok","backend":"go","python_ml":true}` |
| GET | `/api/signs` | Go | All glosses + fingerspelling + counts |
| GET | `/api/signs/<GLOSS>` | Go | Pose data for one gloss; 404 JSON if unknown |
| GET | `/api/translate?text=...` | Go | Word → gloss (`thank you` → `THANK-YOU`, unknown words fingerspelled) |
| GET | `/api/ml/health` | Python (via Go proxy) | ML service health |
| GET | `/api/ml/dataset` | Python (via Go proxy) | WLASL status: present?, glosses, samples, videos |
| GET | `/`, `/js/...`, `/assets/...` | Go | Static frontend (traversal-protected, `.glb` MIME) |

```bash
curl localhost:8000/api/health
curl localhost:8000/api/ml/dataset
curl "localhost:8000/api/translate?text=I%20want%20water"
# {"text": "I want water", "glosses": ["I", "WANT", "WATER"]}
```

## WLASL / ASL

Dataset, licence (C-UDA, academic/non-commercial), citation and the
training pipeline: see [`python/wlasl/README.md`](python/wlasl/README.md).
Dataset files are git-ignored and never committed.

## Deployment note

The live Vercel site is a **static** deploy and is unchanged — Vercel
serves the frontend only. To put this backend online, host Go + Python
together on Render/Railway/Fly.io/a VPS (two processes, Python internal)
and point the frontend at the Go URL.
