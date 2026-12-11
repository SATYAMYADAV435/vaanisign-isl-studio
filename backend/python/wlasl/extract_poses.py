#!/usr/bin/env python3
"""Extract pose keypoints from WLASL videos for avatar retargeting/training.

Input : data/videos/<gloss>/*.mp4
Output: poses/<gloss>/<video>.json  (per-frame hand/body/face keypoints)

Uses MediaPipe Holistic. If mediapipe/opencv are missing, prints install
steps and exits — no fake output.

Usage:  python3 extract_poses.py [--limit N]
"""
import json
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
VIDEOS = BASE / "data" / "videos"
POSES = BASE / "poses"


def require_deps():
    try:
        import cv2  # noqa: F401
        import mediapipe  # noqa: F401
    except ImportError:
        print("Missing dependencies. Install with:")
        print("  pip install -r backend/python/wlasl/requirements.txt")
        sys.exit(1)


def extract_video(path, holistic):
    import cv2

    cap = cv2.VideoCapture(str(path))
    frames = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        result = holistic.process(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))

        def points(landmarks):
            if not landmarks:
                return None
            return [[round(p.x, 4), round(p.y, 4), round(p.z, 4)]
                    for p in landmarks.landmark]

        frames.append({
            "pose": points(result.pose_landmarks),
            "left_hand": points(result.left_hand_landmarks),
            "right_hand": points(result.right_hand_landmarks),
            "face": points(result.face_landmarks),
        })
    cap.release()
    return frames


def main():
    require_deps()
    import mediapipe as mp

    if not VIDEOS.is_dir():
        print(f"No videos at {VIDEOS}. Run download_dataset.py first "
              "(see its --videos steps).")
        return
    limit = None
    if "--limit" in sys.argv:
        limit = int(sys.argv[sys.argv.index("--limit") + 1])
    videos = sorted(VIDEOS.rglob("*.mp4"))
    if limit:
        videos = videos[:limit]
    print(f"Extracting poses from {len(videos)} videos...")
    with mp.solutions.holistic.Holistic(static_image_mode=False) as holistic:
        for video in videos:
            gloss = video.parent.name
            out = POSES / gloss / (video.stem + ".json")
            if out.is_file():
                continue
            out.parent.mkdir(parents=True, exist_ok=True)
            frames = extract_video(video, holistic)
            out.write_text(json.dumps({"gloss": gloss, "frames": frames}),
                           encoding="utf-8")
            print(f"  {gloss}/{video.name}: {len(frames)} frames")
    print("Done. Pose JSON in poses/ (git-ignored).")


if __name__ == "__main__":
    main()
