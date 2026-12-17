# Project Plan: Emotion Recognition Demo (Colab Backend + Vercel Frontend)

## 1. Goal

Build a minimal working demo for a university assignment to record a YouTube video showing a user uploading or capturing a **photo or video** and getting the detected facial emotion (`happy`, `sad`, `angry`, `fear`, `surprise`, `disgust`, `neutral`).

No production hosting, no model training, and no extra scalability features are needed.

---

## 2. Final Architecture

Everything on the backend side runs inside **one Google Colab notebook** (no Gradio, no separate model server, no ngrok).

```text
[Vercel Frontend]  --HTTPS (multipart/form-data)-->  [Cloudflare Quick Tunnel]  -->  [Google Colab: FastAPI + DeepFace]
```

* **Runtime:** Google Colab on **CPU** (fast enough for `DeepFace` on single photos and 1 frame/second video sampling). Only switch to GPU (`T4`) if you later swap in a heavier Hugging Face model.
* **Backend + Model:** FastAPI and `DeepFace` run inside the **same Python process** in Colab. FastAPI receives the image and calls `DeepFace.analyze()` directly in memory.
* **Tunnel:** **Cloudflare Quick Tunnel (`cloudflared`)** only. It creates a free public `https://*.trycloudflare.com` URL with no account, no token, and no warning page.
* **Frontend:** Deployed on Vercel by your teammate.

---

## 3. Repository Files

```text
face-models/
├── PLAN.md
└── backend/
    └── emotion_backend.ipynb   # Single Colab notebook: installs, DeepFace, FastAPI, cloudflared
```

---

## 4. Google Colab Notebook Steps (`emotion_backend.ipynb`)

Run the cells in order before recording:

1. **Install dependencies:**
   * Python packages: `fastapi`, `uvicorn`, `python-multipart`, `numpy`, `opencv-python-headless`, `deepface`, `onnxruntime`.
   * Download the `cloudflared` Linux binary.
2. **Model warm-up:**
   * Force lightweight engine: `os.environ["DEEPFACE_BACKEND_ENGINE"] = "onnx"`.
   * Run one dummy `DeepFace.analyze()` call so model weights download **before** starting the tunnel.
3. **Define FastAPI app:**
   * Enable CORS with `allow_origins=["*"]`, `allow_methods=["GET", "POST"]`, `allow_headers=["*"]`.
   * Process uploaded images in memory (`np.frombuffer` + `cv2.imdecode`), resize if the longest side exceeds `1024px`.
   * Catch `ValueError` when no face is found and return `faces_detected: 0` with `faces: []`.
   * Cast all NumPy numbers to native Python `float`/`int` before returning JSON.
4. **Start `uvicorn` in a background thread:**
   * Bind to `127.0.0.1:8000` (required to be in a thread because Colab already runs an active `asyncio` event loop).
5. **Start `cloudflared` tunnel:**
   * Run `cloudflared tunnel --url http://localhost:8000`.
   * Print the generated `https://*.trycloudflare.com` URL clearly so you can copy it into the Vercel frontend.
6. **Quick check:**
   * Open `{TUNNEL_URL}/health` (or call it from the notebook) to confirm it responds `{"status": "ok"}`.

---

## 5. Exact API Contract

Only **two endpoints** are required.

### `GET /health`
Used by the frontend to verify that the Colab tunnel is alive.

**Response (`200 OK`):**
```json
{
  "status": "ok",
  "model": "deepface"
}
```

### `POST /api/v1/analyze`
* **Content-Type:** `multipart/form-data`
* **Field:** `file` (image file: `.jpg`, `.png`, `.webp`, max 8 MB)

**Response (`200 OK`):**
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

If no face is detected:
```json
{
  "faces_detected": 0,
  "latency_ms": 82.1,
  "faces": []
}
```

---

## 6. Frontend Requirements (Vercel Teammate)

* **Configurable Backend URL (cached):**
  * Store the pasted `https://*.trycloudflare.com` URL in `localStorage` under `emotion_api_base_url`.
  * Trim spaces and trailing `/` before saving.
  * Require `https://` prefix.
  * Show a **Backend URL** input/modal on first load (or when clicked from the header) with a **Test & Save** button that calls `GET {URL}/health`.
* **Automatic Error Recovery:**
  * If any request fails (network error, timeout, `404`, `502`, `503`, `504`), show *"Colab server unreachable — paste the new tunnel URL"*, open the URL modal pre-filled with the last saved value, and allow retrying the same photo/frame.
* **Camera & Upload:**
  * Camera selector via `navigator.mediaDevices.enumerateDevices()` (`kind === "videoinput"`).
  * **Photo:** Capture via `<canvas>` (`toBlob(..., "image/jpeg", 0.85)`) or upload an image file, then `POST` to `/api/v1/analyze`.
  * **Video:** Do **not** upload raw video files to Colab. Extract **1 frame per second** in the browser with `<video>` + `<canvas>` and send each frame to `/api/v1/analyze`.
* **Display:**
  * Show `dominant_emotion`, `confidence`, and score bars for the 7 emotions.
  * If `faces_detected === 0`, show a short prompt asking the user to face the camera with better lighting.

---

## 7. Checklist to Record the YouTube Video

1. Open `emotion_backend.ipynb` in Google Colab (CPU runtime) and run all cells.
2. Copy the printed `https://*.trycloudflare.com` URL.
3. Open the Vercel frontend, paste the URL, click **Test & Save**, and confirm status is **Connected**.
4. Record the video:
   * Capture/upload photos showing different emotions (`happy`, `sad`, `angry`, `surprise`).
   * Record or upload a short video changing expressions and show the emotion results updating.
5. Upload the video to YouTube and submit.