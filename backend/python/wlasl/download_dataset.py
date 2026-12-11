#!/usr/bin/env python3
"""Download WLASL metadata (NOT the 21k videos by default).

WLASL = Word-Level American Sign Language: 2,000 ASL glosses, 21,000+
videos (Li et al., WACV 2020). Licence: C-UDA — academic/non-commercial
use only. Dataset files are never committed to git (see ../../.gitignore).

Usage:
    python3 download_dataset.py            # metadata JSON only (small)
    python3 download_dataset.py --videos   # prints video steps, downloads none
"""
import json
import sys
import urllib.request
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent / "data"
METADATA_URL = (
    "https://raw.githubusercontent.com/dxli94/WLASL/master/"
    "start_kit/WLASL_v0.3.json"
)

MANUAL_STEPS = """
Manual download (official route):
  1. Read and accept the C-UDA licence (academic/non-commercial only).
  2. git clone https://github.com/dxli94/WLASL.git
  3. Copy start_kit/WLASL_v0.3.json to backend/python/wlasl/data/
  4. For videos: cd WLASL/start_kit && python video_downloader.py
     (downloads from YouTube; many links expire — missing/pre-processed
     videos are available on request via the form in that repo's README).
     Put extracted clips in backend/python/wlasl/data/videos/<gloss>/.
  5. Alternative mirror: Hugging Face dataset "Dayeer/WLASL"
     (https://huggingface.co/datasets/Dayeer/WLASL).
"""


def download_metadata():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    dest = DATA_DIR / "WLASL_v0.3.json"
    if dest.is_file():
        print(f"Already present: {dest}")
        return dest
    print(f"Downloading metadata -> {dest}")
    try:
        req = urllib.request.Request(METADATA_URL, headers={"User-Agent": "vaanisign"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = resp.read()
        entries = json.loads(payload)  # validate before saving
        dest.write_bytes(payload)
        samples = sum(len(e.get("instances", [])) for e in entries)
        print(f"OK: {len(entries)} glosses, {samples} samples (metadata only).")
        return dest
    except Exception as exc:  # network blocked, URL moved, etc.
        print(f"Metadata download failed ({exc}).")
        print(MANUAL_STEPS)
        return None


if __name__ == "__main__":
    if "--videos" in sys.argv:
        print("Videos are not auto-downloaded (21k clips, licence-gated).")
        print(MANUAL_STEPS)
    else:
        download_metadata()
