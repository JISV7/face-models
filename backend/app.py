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

import os
import time
from typing import Any

import cv2
import numpy as np
from deepface import DeepFace
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

# --- Config -----------------------------------------------------------------
# DeepFace backend engine (documented in serengil/deepface README):
# export DEEPFACE_BACKEND_ENGINE=onnx  # or tensorflow, pytorch
os.environ.setdefault("DEEPFACE_BACKEND_ENGINE", "onnx")
# YuNet reads its score threshold from this variable (default 0.9, which missed
# faces in group photos).
os.environ.setdefault("yunet_score_threshold", "0.7")

MAX_UPLOAD_MB = 8
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
MAX_IMAGE_SIDE = 1024
ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}
MODEL_NAME = "deepface"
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
    """Decode uploaded bytes into a BGR OpenCV image."""
    array = np.frombuffer(content, dtype=np.uint8)
    image = cv2.imdecode(array, cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(status_code=400, detail="Invalid image file. Use jpg, png, or webp.")
    return image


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


def analyze_image(image: np.ndarray) -> list[dict[str, Any]]:
    """Run DeepFace emotion analysis and return normalized faces.

    DeepFace.analyze() returns a dict (single face) or list[dict] (multiple faces)
    depending on version/input; we handle both. When no face is detected and
    enforce_detection=True, DeepFace raises ValueError.
    """
    # DeepFace docs: DeepFace.analyze(img_path=..., actions=['emotion'])
    # img_path accepts a numpy array (BGR/RGB image) in addition to file paths.
    result = DeepFace.analyze(
        img_path=image,
        actions=["emotion"],
        enforce_detection=True,
        detector_backend="yunet",  # opencv reported a false face on the chin
    )

    if isinstance(result, dict):
        results = [result]
    else:
        results = list(result)

    return [_normalize_face(face) for face in results]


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
            detail=f"Unsupported content type '{file.content_type}'. Use jpg, png, or webp.",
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
    except ValueError:
        # DeepFace raises ValueError when enforce_detection=True and no face is found.
        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        return {"faces_detected": 0, "latency_ms": latency_ms, "faces": []}
    except Exception as exc:  # pragma: no cover - defensive for demo runtime
        raise HTTPException(status_code=500, detail=f"Analysis failed: {type(exc).__name__}") from exc

    latency_ms = round((time.perf_counter() - started) * 1000, 2)
    return {
        "faces_detected": len(faces),
        "latency_ms": latency_ms,
        "faces": faces,
    }


def warmup() -> None:
    """Load DeepFace emotion model weights before serving/tunneling."""
    dummy = np.zeros((224, 224, 3), dtype=np.uint8)
    # enforce_detection=False so the dummy image doesn't fail the warm-up.
    DeepFace.analyze(
        img_path=dummy,
        actions=["emotion"],
        enforce_detection=False,
        detector_backend="yunet",
    )


if __name__ == "__main__":
    import uvicorn

    # Warm up before accepting requests (weights download happens here).
    print("Warming up DeepFace model (first run may download weights)...")
    warmup()
    print("Model ready. Starting server on http://127.0.0.1:8000")
    uvicorn.run(app, host="127.0.0.1", port=8000)
