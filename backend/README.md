# Emotion Recognition Demo — Backend

Minimal backend for the university demo. It exposes the exact API contract expected by the Vercel frontend and can run:

- **Cloud (recommended for demo):** as a single Google Colab notebook (`emotion_backend.ipynb`) with a Cloudflare Quick Tunnel.
- **Local (for testing):** as a normal FastAPI app (`app.py`).

## API contract

- `GET /health` -> `{"status":"ok","model":"emotiefflib"}`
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

When no face is detected, the API returns:

```json
{ "faces_detected": 0, "latency_ms": 82.1, "faces": [] }
```

## Option A — Google Colab (for the demo video)

1. Open `backend/emotion_backend.ipynb` in Google Colab (CPU runtime is enough).
2. Run cells **in order**.
3. Wait for the model warm-up (first run downloads the YOLOv11n and EmotiEffLib weights).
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

- **Face detection — DeepFace YOLOv11n (ONNX)**: face regions come from DeepFace's `yolov11n` detector (`deepface.modules.modeling.build_model("face_detector", "yolov11n")`), run directly on the image (with the same black border `extract_faces` uses) to avoid DeepFace's OpenCV eye-alignment step. It detects small faces in group photos accurately and avoids the false/duplicate detections of the old Haar cascade (`opencv`), while running fast on CPU via `onnxruntime`. It downloads its weights automatically on first run. You can override the detector with `EMOTION_DETECTOR_BACKEND` (e.g. `retinaface`, `centerface`).  
  Source: https://github.com/serengil/deepface (README, backend engines)
- **Emotion classification — EmotiEffLib (ONNX)**: detected RGB face crops are classified by `EmotiEffLibRecognizer(engine="onnx", model_name="enet_b2_7")` from `emotiefflib.facial_analysis` (successor of HSEmotion). `enet_b2_7` is trained on AffectNet and predicts the exact 7 emotions exposed by the API (`Anger, Disgust, Fear, Happiness, Neutral, Sadness, Surprise`); scores are returned as percentages. It runs on CPU via ONNX Runtime and downloads its weights to `~/.emotiefflib/` on first run. Override the model with `EMOTION_MODEL_NAME` (e.g. `enet_b2_8`, which adds `Contempt`; that class is dropped and the remaining 7 scores are renormalized to 100%).  
  Source: https://github.com/sb-ai-lab/EmotiEffLib
- **FastAPI file uploads**: `UploadFile`/`File(...)` require `python-multipart`; uploaded files are form-data.  
  Source: https://fastapi.tiangolo.com/tutorial/request-files/
- **FastAPI CORS**: `CORSMiddleware` with explicit origins/methods/headers; wildcard origins cannot be combined with credentials.  
  Source: https://fastapi.tiangolo.com/tutorial/cors/
- **Cloudflare Quick Tunnel**: `cloudflared tunnel --url http://localhost:8080` creates a temporary `https://*.trycloudflare.com` URL with no account (for testing/dev).  
  Source: https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/

## Known demo caveats

- Quick Tunnel URL is ephemeral and request-limited (not for production) — fine for the video demo.
- First request is slower if warm-up didn't run; the notebook/app warms up the YOLOv11n detector and EmotiEffLib model before serving.
- Video mode is handled entirely by the frontend: uploaded videos (while playing) and live camera previews are sampled frame by frame on a canvas, sending one JPEG frame at a time to the same `POST /api/v1/analyze` endpoint. A new frame is only sent after the previous response finishes, so the backend is never flooded; live camera mode can also record the stream locally with `MediaRecorder` and download it.
- Emotion confidence is EmotiEffLib's probability (0-100 scale) for the dominant label; the UI should display it as returned.
- Detected boxes are deduplicated (IoU >= 0.5) as a safety net against duplicate faces, and uploads are decoded with Pillow first (resized to max 1024 px) so EXIF orientation and AVIF files work.
