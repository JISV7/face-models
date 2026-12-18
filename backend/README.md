# Emotion Recognition Demo — Backend

Minimal backend for the university demo. It exposes the exact API contract expected by the Vercel frontend and can run:

- **Cloud (recommended for demo):** as a single Google Colab notebook (`emotion_backend.ipynb`) with a Cloudflare Quick Tunnel.
- **Local (for testing):** as a normal FastAPI app (`app.py`).

## API contract

- `GET /health` -> `{"status":"ok","model":"deepface"}`
- `POST /api/v1/analyze` (`multipart/form-data`, field `file`, image jpg/png/webp/avif, max 8 MB)

Example success response:

```json
{
  "faces_detected": 1,
  "latency_ms": 145.3,
  "faces": [
    {
      "dominant_emotion": "happy",
      "confidence": 94.12,
      "scores": {
        "angry": 0.4,
        "disgust": 0.01,
        "fear": 0.2,
        "happy": 94.12,
        "sad": 0.15,
        "surprise": 2.1,
        "neutral": 3.02
      },
      "region": { "x": 180, "y": 95, "w": 240, "h": 240 }
    }
  ]
}
```

When no face is detected (DeepFace raises `ValueError` with `enforce_detection=True`), the API returns:

```json
{ "faces_detected": 0, "latency_ms": 82.1, "faces": [] }
```

## Option A — Google Colab (for the demo video)

1. Open `backend/emotion_backend.ipynb` in Google Colab (CPU runtime is enough).
2. Run cells **in order**.
3. Wait for the model warm-up (first run downloads DeepFace weights).
4. Copy the printed `https://*.trycloudflare.com` URL.
5. Paste it into the Vercel frontend and click **Test & Save** (it calls `GET /health`).
6. Keep the notebook running while recording.

Notes:
- The tunnel URL changes every run. If it dies, re-run the tunnel cell and paste the new URL.
- The notebook starts Uvicorn in a background thread because Colab already runs an asyncio event loop.

## Option B — Local test (Windows / your machine)

From the repo root:

```powershell
# 1) Create/activate a venv (optional but recommended)
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2) Install deps
pip install -r backend/requirements.txt

# 3) Run the API
uvicorn backend.app:app --host 127.0.0.1 --port 8000 --reload
```

Test:

```powershell
# Health
curl http://127.0.0.1:8000/health

# Analyze (replace with a real image path)
curl -X POST "http://127.0.0.1:8000/api/v1/analyze" -F "file=@C:\path\to\photo.jpg"
```

Local URL for the frontend (when testing locally): `http://127.0.0.1:8000`.

## Implementation notes / sources

- **DeepFace**: `DeepFace.analyze(..., actions=['emotion'])` returns emotion scores + dominant emotion; face region is included in the result. No-face cases can raise `ValueError` when detection is enforced. DeepFace supports backend engines and documents `DEEPFACE_BACKEND_ENGINE=onnx|tensorflow|pytorch`.  
  Source: https://github.com/serengil/deepface (README)
- **FastAPI file uploads**: `UploadFile`/`File(...)` require `python-multipart`; uploaded files are form-data.  
  Source: https://fastapi.tiangolo.com/tutorial/request-files/
- **FastAPI CORS**: `CORSMiddleware` with explicit origins/methods/headers; wildcard origins cannot be combined with credentials.  
  Source: https://fastapi.tiangolo.com/tutorial/cors/
- **Cloudflare Quick Tunnel**: `cloudflared tunnel --url http://localhost:8080` creates a temporary `https://*.trycloudflare.com` URL with no account (for testing/dev).  
  Source: https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/

## Known demo caveats

- Quick Tunnel URL is ephemeral and request-limited (not for production) — fine for the video demo.
- First request is slower if warm-up didn't run; the notebook warms up before starting the tunnel.
- Emotion confidence is DeepFace's emotion score (0-100 scale) for the dominant label; the UI should display it as returned.
- The detector backend is **YOLOv11n (ONNX)**: it detects small faces in group photos accurately and avoids the false/duplicate detections of the old Haar cascade (`opencv`), while running fast on CPU via `onnxruntime`. It downloads its ~10 MB weights automatically on first run. You can override it with `EMOTION_DETECTOR_BACKEND` (e.g. `retinaface`, `centerface`).
- Detected boxes are deduplicated (IoU >= 0.5) as a safety net against duplicate faces, and uploads are decoded with Pillow first so EXIF orientation and AVIF files work.
