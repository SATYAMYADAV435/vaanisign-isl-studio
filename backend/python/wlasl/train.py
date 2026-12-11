#!/usr/bin/env python3
"""ASL model training entrypoint (WLASL) — scaffold, no fake results.

Pipeline:
  download_dataset.py  -> data/WLASL_v0.3.json (+ videos, manual)
  extract_poses.py     -> poses/<gloss>/*.json (MediaPipe keypoints)
  train.py             -> recognition model (this file)

TODO before real training:
  1. Decide task: sign recognition (video/pose -> gloss) and/or
     gloss -> avatar pose sequence generation for the 3D signer.
  2. Build dataset loader over poses/ with WLASL train/val/test splits
     from the metadata "split" field.
  3. Model: temporal model over keypoints (e.g. Transformer/TCN in
     PyTorch — uncomment torch in requirements.txt).
  4. Evaluate on WLASL test split; report top-1/top-5 honestly.
  5. Export trained weights to checkpoints/ (git-ignored); serve via
     the Python ML service (/api/ml/*, proxied by Go).
"""
import json
from pathlib import Path

BASE = Path(__file__).resolve().parent
METADATA = BASE / "data" / "WLASL_v0.3.json"
POSES = BASE / "poses"


def dataset_summary():
    if not METADATA.is_file():
        return "WLASL metadata not downloaded yet — run download_dataset.py."
    entries = json.loads(METADATA.read_text(encoding="utf-8"))
    splits = {}
    for entry in entries:
        for inst in entry.get("instances", []):
            splits[inst.get("split", "?")] = splits.get(inst.get("split", "?"), 0) + 1
    pose_files = len(list(POSES.rglob("*.json"))) if POSES.is_dir() else 0
    return (f"{len(entries)} glosses, splits={splits}, "
            f"extracted pose files={pose_files}")


if __name__ == "__main__":
    print("WLASL/ASL training scaffold")
    print(dataset_summary())
    print("Training not implemented yet — see TODOs in this file.")
