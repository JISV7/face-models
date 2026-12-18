"""Local/Colab-compatible FastAPI backend for the emotion recognition demo.

This module exposes the exact API contract required by the frontend:
- GET  /health
- POST /api/v1/analyze  (multipart/form-data, field: file)

Run locally:
    uvicorn backend.app:app --host 127.0.0.1 --port 8000 --reload

The Colab notebook (backend/emotion_backend.ipynb) uses the same logic in a
self-contained form so it can run as a single notebook.
"""

from __future__ import annotations

import io
import os
import time
from typing import Any

import cv2
import numpy as np
from deepface.modules.modeling import build_model
from emotiefflib.facial_analysis import EmotiEffLibRecognizer
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, ImageOps

# --- Config -----------------------------------------------------------------
# DeepFace backend engine (documented in serengil/deepface README):
# export DEEPFACE_BACKEND_ENGINE=onnx  # or tensorflow, pytorch
# DeepFace is used for face detection only; its ONNX YOLO models run on
# onnxruntime (already required).
os.environ.setdefault("DEEPFACE_BACKEND_ENGINE", "onnx")

# YOLOv11n (ONNX) is far more accurate than the Haar cascade ("opencv") backend:
# it avoids false/duplicate faces and finds small faces in group photos, while
# staying fast on CPU because it runs on onnxruntime (already required).
# Override with EMOTION_DETECTOR_BACKEND if needed (e.g. "retinaface", "centerface").
DETECTOR_BACKEND = os.environ.get("EMOTION_DETECTOR_BACKEND", "yolov11n")

# EmotiEffLib (successor of HSEmotion) classifies facial emotions on CPU with
# AffectNet-trained EfficientNet models via ONNX Runtime. "enet_b2_7" predicts
# the exact 7 emotions exposed by the API. Override with EMOTION_MODEL_NAME if
# needed (e.g. "enet_b2_8"; 8-class models also return "Contempt", which we drop
# and renormalize).
EMOTION_MODEL_NAME = os.environ.get("EMOTION_MODEL_NAME", "enet_b2_7")

EMOTION_LABEL_MAP = {
    "Anger": "angry",
    "Disgust": "disgust",
    "Fear": "fear",
    "Happiness": "happy",
    "Sadness": "sad",
    "Surprise": "surprise",
    "Neutral": "neutral",
}

MAX_UPLOAD_MB = 8
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
MAX_IMAGE_SIDE = 1024
ALLOWED_CONTENT_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/avif",
}
MODEL_NAME = "emotiefflib"
EMOTIONS = ["angry", "disgust", "fear", "happy", "sad", "surprise", "neutral"]

app = FastAPI(title="Emotion Recognition Demo API", version="1.0.0")

# CORS: allow the Vercel frontend (and local dev) to call the Colab tunnel.
# FastAPI CORS middleware docs: https://fastapi.tiangolo.com/tutorial/cors/
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,  # must be False when allow_origins is ["*"]
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


def _native_number(value: Any) -> float | int:
    """Convert numpy scalars to native Python numbers for JSON serialization."""
    if isinstance(value, (np.floating,)):
        return float(value)
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (float, int)):
        return value
    return float(value)


def _resize_if_needed(image: np.ndarray, max_side: int = MAX_IMAGE_SIDE) -> np.ndarray:
    """Resize image in-place-ish so the longest side is <= max_side."""
    height, width = image.shape[:2]
    longest = max(height, width)
    if longest <= max_side:
        return image
    scale = max_side / float(longest)
    new_size = (max(1, int(width * scale)), max(1, int(height * scale)))
    return cv2.resize(image, new_size, interpolation=cv2.INTER_AREA)


def _decode_image(content: bytes) -> np.ndarray:
    """Decode uploaded bytes into a BGR OpenCV image.

    Pillow is used first so EXIF orientation is applied (matching the browser
    preview) and formats OpenCV cannot decode on its own, such as AVIF, work.
    OpenCV stays as a fallback for anything Pillow rejects.
    """
    try:
        with Image.open(io.BytesIO(content)) as pil_image:
            rgb = ImageOps.exif_transpose(pil_image).convert("RGB")
            return cv2.cvtColor(np.asarray(rgb), cv2.COLOR_RGB2BGR)
    except Exception:
        pass

    array = np.frombuffer(content, dtype=np.uint8)
    image = cv2.imdecode(array, cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(
            status_code=400,
            detail="Invalid image file. Use jpg, png, webp, or avif.",
        )
    return image


def _iou(first: dict[str, Any], second: dict[str, Any]) -> float:
    """Intersection over union of two {x, y, w, h} regions."""
    ax2 = first["x"] + first["w"]
    ay2 = first["y"] + first["h"]
    bx2 = second["x"] + second["w"]
    by2 = second["y"] + second["h"]
    inter_w = max(0, min(ax2, bx2) - max(first["x"], second["x"]))
    inter_h = max(0, min(ay2, by2) - max(first["y"], second["y"]))
    intersection = inter_w * inter_h
    if intersection == 0:
        return 0.0
    union = first["w"] * first["h"] + second["w"] * second["h"] - intersection
    return intersection / float(union) if union > 0 else 0.0


def _dedupe_faces(faces: list[dict[str, Any]], iou_threshold: float = 0.5) -> list[dict[str, Any]]:
    """Drop duplicate detections that describe the same face.

    The YOLO backend already applies non-maximum suppression, but keeping this
    guard avoids showing the same person twice if a detector returns overlapping
    boxes (the most common cause of "more faces than people").
    """
    kept_faces: list[dict[str, Any]] = []
    kept_boxes: list[dict[str, int]] = []
    for face in faces:
        region = face.get("region", {}) or {}
        box = {
            "x": int(_native_number(region.get("x", 0))),
            "y": int(_native_number(region.get("y", 0))),
            "w": int(_native_number(region.get("w", 0))),
            "h": int(_native_number(region.get("h", 0))),
        }
        if box["w"] <= 0 or box["h"] <= 0:
            continue
        if any(_iou(box, other) >= iou_threshold for other in kept_boxes):
            continue
        kept_boxes.append(box)
        kept_faces.append(face)
    return kept_faces


def _normalize_scores(raw: dict[str, Any]) -> dict[str, float]:
    """Return scores for the 7 expected emotions as native floats."""
    scores: dict[str, float] = {}
    for emotion in EMOTIONS:
        scores[emotion] = round(float(raw.get(emotion, 0.0)), 2)
    return scores


def _normalize_face(face: dict[str, Any]) -> dict[str, Any]:
    """Map a DeepFace analyze result to the API contract."""
    raw_scores = face.get("emotion", {}) or {}
    scores = _normalize_scores(raw_scores)
    dominant = face.get("dominant_emotion")
    if not dominant:
        dominant = max(scores, key=scores.get) if scores else "neutral"

    confidence = scores.get(dominant)
    if confidence is None:
        # Fallback: compute from raw scores if dominant label casing differs.
        confidence = float(raw_scores.get(dominant, 0.0))

    region = face.get("region", {}) or {}
    return {
        "dominant_emotion": str(dominant),
        "confidence": round(float(confidence), 2),
        "scores": scores,
        "region": {
            "x": int(_native_number(region.get("x", 0))),
            "y": int(_native_number(region.get("y", 0))),
            "w": int(_native_number(region.get("w", 0))),
            "h": int(_native_number(region.get("h", 0))),
        },
    }


_detector: Any = None
_emotion_recognizer: Any = None


def _get_detector() -> Any:
    """Build (once) the DeepFace face detector selected by DETECTOR_BACKEND."""
    global _detector
    if _detector is None:
        _detector = build_model(task="face_detector", model_name=DETECTOR_BACKEND)
    return _detector


def _get_emotion_recognizer() -> Any:
    """Build (once) the EmotiEffLib ONNX emotion classifier and its weights."""
    global _emotion_recognizer
    if _emotion_recognizer is None:
        _emotion_recognizer = EmotiEffLibRecognizer(
            engine="onnx",
            model_name=EMOTION_MODEL_NAME,
        )
    return _emotion_recognizer


def _detect_faces(image: np.ndarray) -> list[dict[str, Any]]:
    """Detect faces with DeepFace's detector backend and return regions.

    We add a black border before detection, like DeepFace.extract_faces does,
    so faces/artifacts touching the image edges are handled consistently. This
    avoids spurious edge detections without calling DeepFace's OpenCV eye
    alignment (unavailable in opencv 5.1 headless).
    """
    detector = _get_detector()
    height, width = image.shape[:2]
    height_border = int(0.5 * height)
    width_border = int(0.5 * width)
    padded = cv2.copyMakeBorder(
        image,
        height_border,
        height_border,
        width_border,
        width_border,
        cv2.BORDER_CONSTANT,
        value=[0, 0, 0],
    )

    faces: list[dict[str, Any]] = []
    for area in detector.detect_faces(padded):
        x = int(area.x) - width_border
        y = int(area.y) - height_border
        left = max(0, min(width, x))
        top = max(0, min(height, y))
        right = max(0, min(width, x + int(area.w)))
        bottom = max(0, min(height, y + int(area.h)))
        if right <= left or bottom <= top:
            continue
        faces.append(
            {
                "region": {
                    "x": left,
                    "y": top,
                    "w": right - left,
                    "h": bottom - top,
                }
            }
        )
    return faces


def _classify_emotions(crops_rgb: list[np.ndarray]) -> list[dict[str, float]]:
    """Classify RGB face crops with EmotiEffLib, returning error scores in %."""
    recognizer = _get_emotion_recognizer()
    _, raw_scores = recognizer.predict_emotions(crops_rgb, logits=False)
    index_to_label = recognizer.idx_to_emotion_class
    results: list[dict[str, float]] = []
    for row in np.asarray(raw_scores):
        scores = {emotion: 0.0 for emotion in EMOTIONS}
        total = 0.0
        for index, probability in enumerate(row):
            key = EMOTION_LABEL_MAP.get(index_to_label.get(index, ""))
            if key is None:
                # 8-class models include "Contempt"; ignore it and renormalize.
                continue
            value = float(probability) * 100.0
            scores[key] += value
            total += value
        if total > 0:
            scores = {
                emotion: value * 100.0 / total
                for emotion, value in scores.items()
            }
        results.append(scores)
    return results


def analyze_image(image: np.ndarray) -> list[dict[str, Any]]:
    """Detect faces with YOLOv11n and classify their emotions with EmotiEffLib.

    `image` is expected as BGR (OpenCV) and is the already-resized image used
    for detection coordinates. Face crops are converted to RGB for EmotiEffLib.
    """
    faces = _dedupe_faces(_detect_faces(image))
    if not faces:
        return []

    crops_rgb: list[np.ndarray] = []
    for face in faces:
        region = face["region"]
        crop_bgr = image[
            region["y"] : region["y"] + region["h"],
            region["x"] : region["x"] + region["w"],
        ]
        crops_rgb.append(cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2RGB))

    emotion_scores = _classify_emotions(crops_rgb)
    results: list[dict[str, Any]] = []
    for face, scores in zip(faces, emotion_scores):
        dominant = max(EMOTIONS, key=lambda emotion: scores.get(emotion, 0.0))
        results.append(
            _normalize_face(
                {
                    "emotion": scores,
                    "dominant_emotion": dominant,
                    "region": face["region"],
                }
            )
        )
    return results


@app.get("/health")
def health() -> dict[str, str]:
    """Liveness/contract check for the frontend."""
    return {"status": "ok", "model": MODEL_NAME}


@app.post("/api/v1/analyze")
async def analyze(file: UploadFile = File(...)) -> dict[str, Any]:
    """Analyze facial emotion from an uploaded image.

    Accepts multipart/form-data with field name `file`.
    Returns the exact contract expected by the Vercel frontend.
    """
    started = time.perf_counter()

    if file.content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Unsupported content type '{file.content_type}'. "
                "Use jpg, png, webp, or avif."
            ),
        )

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty file.")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"File too large. Max size is {MAX_UPLOAD_MB} MB.",
        )

    image = _decode_image(content)
    image = _resize_if_needed(image)

    try:
        faces = analyze_image(image)
    except Exception as exc:  # pragma: no cover - defensive for demo runtime
        raise HTTPException(status_code=500, detail=f"Analysis failed: {type(exc).__name__}: {exc}") from exc

    latency_ms = round((time.perf_counter() - started) * 1000, 2)
    return {
        "faces_detected": len(faces),
        "latency_ms": latency_ms,
        "faces": faces,
    }


def warmup() -> None:
    """Load the face detector and EmotiEffLib weights before serving."""
    _get_detector()
    recognizer = _get_emotion_recognizer()
    # Exercise the ONNX session once so the first request stays fast.
    dummy_face = np.zeros((224, 224, 3), dtype=np.uint8)
    recognizer.predict_emotions(dummy_face, logits=False)


if __name__ == "__main__":
    import uvicorn

    # Warm up before accepting requests (weights download happens here).
    print("Warming up detector and EmotiEffLib model (first run may download weights)...")
    warmup()
    print("Model ready. Starting server on http://127.0.0.1:8000")
    uvicorn.run(app, host="127.0.0.1", port=8000)
