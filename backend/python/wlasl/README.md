# WLASL — ASL dataset (Python ML service only)

VaaniSign's model direction is **ASL (American Sign Language)**, and the
training dataset is **WLASL**, kept inside the Python backend — Go never
touches it.

## What WLASL is

- Word-Level American Sign Language: **2,000 glosses, 21,000+ videos**
  of signers, collected from YouTube.
- Paper: Li, Rodriguez, Yu, Li — "Word-level Deep Sign Language
  Recognition from Video: A New Large-scale Dataset and Methods
  Comparison", WACV 2020. Cite it in any publication/report.
- Official repo: <https://github.com/dxli94/WLASL>
- Mirror: <https://huggingface.co/datasets/Dayeer/WLASL>

## ⚠️ Licence

WLASL is under the **Computational Use of Data Agreement (C-UDA)**:
**academic / non-commercial use only.** Do not use the data (or models
trained on it) commercially without checking the terms, and **never
commit dataset files to git** — `data/`, `videos/`, `poses/`,
`checkpoints/` are git-ignored (`backend/.gitignore`).

## Pipeline

```bash
# 1. Metadata (small JSON; videos are a manual, licence-gated step)
python3 backend/python/wlasl/download_dataset.py
python3 backend/python/wlasl/download_dataset.py --videos   # instructions

# 2. Pose extraction (needs: pip install -r requirements.txt)
python3 backend/python/wlasl/extract_poses.py --limit 20

# 3. Training scaffold (dataset summary + TODOs)
python3 backend/python/wlasl/train.py
```

| File | Purpose |
|---|---|
| `download_dataset.py` | Fetches `WLASL_v0.3.json` metadata; prints exact manual steps for videos |
| `extract_poses.py` | MediaPipe Holistic keypoints per video → `poses/<gloss>/*.json` for avatar retargeting/training |
| `train.py` | Training entrypoint scaffold (loader, splits, model TODOs) |
| `requirements.txt` | Training-only deps (mediapipe, opencv, numpy; torch optional) |

Dataset status is exposed by the ML service at `GET /api/ml/dataset`
(through Go: `GET http://localhost:8000/api/ml/dataset`).
