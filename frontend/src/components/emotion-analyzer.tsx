"use client";

import {
  type ChangeEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  analyzeImage,
  checkHealth,
  DEFAULT_BASE_URL,
  getApiBaseUrl,
  normalizeBaseUrl,
  setApiBaseUrl,
} from "@/lib/api";
import { EMOTIONS, emotionLabel, formatPercent } from "@/lib/emotions";
import type { AnalyzeResponse, EmotionKey, FaceResult } from "@/lib/types";

type Mode = "upload" | "photo" | "video";
type ConnStatus = "idle" | "checking" | "ok" | "error";

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "image/avif"];
const VIDEO_ACCEPT = "video/mp4,video/webm,video/ogg,video/quicktime";
// Backend resizes images so the longest side is at most 1024 before analysis.
const BACKEND_MAX_IMAGE_SIDE = 1024;
// Live frames are downscaled before upload to keep the analysis loop fluid.
const LIVE_MAX_FRAME_SIDE = 960;
// Minimum delay between analyzed frames (the next frame waits for the request).
const LIVE_FRAME_INTERVAL_MS = 250;

type VideoSource = "file" | "camera";

interface LiveFrameSize {
  width: number;
  height: number;
}

interface RecordedVideo {
  url: string;
  mimeType: string;
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: string }).name === "AbortError"
  );
}

function isEmotionKey(value: string): value is EmotionKey {
  return (EMOTIONS as string[]).includes(value);
}

function dominantKey(face: FaceResult): EmotionKey {
  if (isEmotionKey(face.dominant_emotion)) return face.dominant_emotion;
  let best: EmotionKey = "neutral";
  let bestVal = -1;
  for (const key of EMOTIONS) {
    const val = face.scores[key] ?? 0;
    if (val > bestVal) {
      bestVal = val;
      best = key;
    }
  }
  return best;
}

function confidenceFor(face: FaceResult): number {
  const key = dominantKey(face);
  return typeof face.confidence === "number"
    ? face.confidence
    : (face.scores[key] ?? 0);
}

function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.readAsDataURL(file);
  });
}

async function makeFaceThumb(
  sourceDataUrl: string,
  region: FaceResult["region"],
): Promise<string | null> {
  const img = new Image();
  img.decoding = "async";
  img.src = sourceDataUrl;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("img load error"));
  });

  // The backend returns regions in the coordinate space of the resized image
  // (longest side <= 1024); map them back to the original image dimensions.
  const longestSide = Math.max(img.naturalWidth, img.naturalHeight);
  const backendScale =
    longestSide > BACKEND_MAX_IMAGE_SIDE
      ? BACKEND_MAX_IMAGE_SIDE / longestSide
      : 1;
  const faceX = region.x / backendScale;
  const faceY = region.y / backendScale;
  const faceW = region.w / backendScale;
  const faceH = region.h / backendScale;

  const pad = 0.2;
  const x = Math.max(0, Math.floor(faceX - faceW * pad));
  const y = Math.max(0, Math.floor(faceY - faceH * pad));
  const w = Math.min(img.naturalWidth - x, Math.ceil(faceW * (1 + pad * 2)));
  const h = Math.min(img.naturalHeight - y, Math.ceil(faceH * (1 + pad * 2)));
  if (w <= 0 || h <= 0) return null;

  const size = 160;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#e8eeec";
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, x, y, w, h, 0, 0, size, size);
  return canvas.toDataURL("image/jpeg", 0.9);
}

async function captureVideoFrame(
  video: HTMLVideoElement,
): Promise<{ blob: Blob; width: number; height: number } | null> {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  if (!sourceWidth || !sourceHeight) return null;

  const scale = Math.min(
    1,
    LIVE_MAX_FRAME_SIDE / Math.max(sourceWidth, sourceHeight),
  );
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), "image/jpeg", 0.8);
  });
  return blob ? { blob, width, height } : null;
}

export function EmotionAnalyzer() {
  const [baseUrl, setBaseUrl] = useState(DEFAULT_BASE_URL);
  const [connStatus, setConnStatus] = useState<ConnStatus>("idle");
  const [connMessage, setConnMessage] = useState<string>("");

  const [mode, setMode] = useState<Mode>("upload");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [sourceDataUrl, setSourceDataUrl] = useState<string | null>(null);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalyzeResponse | null>(null);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [faceThumbs, setFaceThumbs] = useState<Record<number, string>>({});

  // camera
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const baseUrlRef = useRef(baseUrl);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  // video / live analysis / recording
  const [videoSource, setVideoSource] = useState<VideoSource>("file");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [isLiveAnalyzing, setIsLiveAnalyzing] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveFrameSize, setLiveFrameSize] = useState<LiveFrameSize | null>(
    null,
  );
  const [isRecording, setIsRecording] = useState(false);
  const [recordedVideo, setRecordedVideo] = useState<RecordedVideo | null>(
    null,
  );

  // load base url from storage
  useEffect(() => {
    setBaseUrl(getApiBaseUrl());
  }, []);

  useEffect(() => {
    baseUrlRef.current = baseUrl;
  }, [baseUrl]);

  // cleanup object URL
  useEffect(() => {
    return () => {
      if (previewUrl?.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // cleanup selected video object URL
  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  // cleanup recorded video object URL
  useEffect(() => {
    return () => {
      if (recordedVideo) URL.revokeObjectURL(recordedVideo.url);
    };
  }, [recordedVideo]);

  const stopCamera = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // ignore recorder stop errors while tearing down
      }
    }
    mediaRecorderRef.current = null;
    setIsRecording(false);
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    const currentVideo = videoRef.current;
    if (currentVideo?.srcObject) {
      currentVideo.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const stopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        mediaRecorderRef.current = null;
        setIsRecording(false);
      }
    } else {
      setIsRecording(false);
    }
  }, []);

  async function refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const all = await navigator.mediaDevices.enumerateDevices();
    const cams = all.filter((d) => d.kind === "videoinput");
    setDevices(cams);
    if (!selectedDeviceId && cams.length > 0) {
      setSelectedDeviceId(cams[0].deviceId);
    }
  }

  const cameraActive =
    mode === "photo" || (mode === "video" && videoSource === "camera");

  // Manage camera lifecycle by mode / video source / selected device.
  useEffect(() => {
    if (!cameraActive) {
      stopCamera();
      return;
    }

    let cancelled = false;
    setCameraError(null);
    setCameraReady(false);
    stopCamera();

    async function initCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Este navegador no soporta acceso a cámara.");
        setIsLiveAnalyzing(false);
        return;
      }
      try {
        const constraints: MediaStreamConstraints = {
          video: selectedDeviceId
            ? { deviceId: { exact: selectedDeviceId } }
            : true,
          audio: false,
        };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraReady(true);

        // Refresh labels/ids after permission is granted.
        const all = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) return;
        const cams = all.filter((d) => d.kind === "videoinput");
        setDevices(cams);
        if (!selectedDeviceId && cams.length > 0) {
          setSelectedDeviceId(cams[0].deviceId);
        }
      } catch (err) {
        if (cancelled) return;
        setIsLiveAnalyzing(false);
        const msg =
          err instanceof Error
            ? err.message
            : "No se pudo acceder a la cámara.";
        setCameraError(`No se pudo iniciar la cámara: ${msg}`);
      }
    }

    void initCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [cameraActive, selectedDeviceId, stopCamera]);

  // Live analysis loop for both video file playback and camera preview.
  // Sends one frame at a time: the next frame starts only after the previous
  // request finishes, so the backend is never flooded.
  useEffect(() => {
    if (mode !== "video" || !isLiveAnalyzing) return;

    let cancelled = false;
    let timer: number | null = null;
    const controller = new AbortController();

    async function analyzeNextFrame() {
      if (cancelled) return;
      const video = videoRef.current;
      const hasFrame =
        !!video &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0;
      const isPlaying =
        !!video &&
        (videoSource === "camera" || (!video.paused && !video.ended));
      let failed = false;

      if (hasFrame && isPlaying && video) {
        try {
          const frame = await captureVideoFrame(video);
          if (frame && !cancelled) {
            const data = await analyzeImage(
              baseUrlRef.current,
              frame.blob,
              "frame.jpg",
              controller.signal,
            );
            if (!cancelled) {
              setLiveFrameSize({ width: frame.width, height: frame.height });
              setResult(data);
              setLiveError(null);
            }
          }
        } catch (err) {
          if (!cancelled && !isAbortError(err)) {
            failed = true;
            setLiveError(
              err instanceof Error
                ? err.message
                : "Error al analizar el frame del video.",
            );
          }
        }
      }

      if (!cancelled) {
        const delay = failed ? 1000 : LIVE_FRAME_INTERVAL_MS;
        timer = window.setTimeout(() => void analyzeNextFrame(), delay);
      }
    }

    void analyzeNextFrame();

    return () => {
      cancelled = true;
      controller.abort();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [isLiveAnalyzing, mode, videoSource]);

  // Draw face boxes over the live video while analysis is running.
  useEffect(() => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!isLiveAnalyzing || mode !== "video" || !result || !liveFrameSize) {
      return;
    }
    if (result.faces.length === 0) return;
    const video = videoRef.current;
    if (!video) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const intrinsicWidth = video.videoWidth || liveFrameSize.width;
    const intrinsicHeight = video.videoHeight || liveFrameSize.height;
    const fit = Math.min(
      rect.width / intrinsicWidth,
      rect.height / intrinsicHeight,
    );
    const drawnWidth = intrinsicWidth * fit;
    const drawnHeight = intrinsicHeight * fit;
    const offsetX = (rect.width - drawnWidth) / 2;
    const offsetY = (rect.height - drawnHeight) / 2;

    for (const face of result.faces) {
      const faceX =
        offsetX + (face.region.x / liveFrameSize.width) * drawnWidth;
      const faceY =
        offsetY + (face.region.y / liveFrameSize.height) * drawnHeight;
      const faceW = (face.region.w / liveFrameSize.width) * drawnWidth;
      const faceH = (face.region.h / liveFrameSize.height) * drawnHeight;
      ctx.strokeStyle = "#0f766e";
      ctx.lineWidth = 2;
      ctx.strokeRect(faceX, faceY, faceW, faceH);

      const label = `${emotionLabel(dominantKey(face))} ${confidenceFor(face).toFixed(0)}%`;
      ctx.font = "600 12px system-ui, -apple-system, sans-serif";
      const textWidth = ctx.measureText(label).width;
      const labelY = Math.max(0, faceY - 22);
      ctx.fillStyle = "rgba(15, 118, 110, 0.92)";
      ctx.fillRect(faceX, labelY, textWidth + 14, 20);
      ctx.fillStyle = "#ffffff";
      ctx.textBaseline = "middle";
      ctx.fillText(label, faceX + 7, labelY + 10);
    }
  }, [isLiveAnalyzing, liveFrameSize, mode, result]);

  async function handleTestConnection() {
    const normalized = normalizeBaseUrl(baseUrl);
    setBaseUrl(normalized);
    setApiBaseUrl(normalized);
    setConnStatus("checking");
    setConnMessage("");
    try {
      const health = await checkHealth(normalized);
      setConnStatus("ok");
      setConnMessage(`Conectado (${health.model})`);
    } catch (err) {
      setConnStatus("error");
      setConnMessage(
        err instanceof Error
          ? err.message
          : "No se pudo conectar con el backend.",
      );
    }
  }

  function resetAnalysis() {
    setResult(null);
    setError(null);
    setExpanded({});
    setFaceThumbs({});
  }

  async function loadImageFile(file: File) {
    setError(null);
    if (!ACCEPTED.includes(file.type)) {
      setError("Formato no soportado. Usa JPG, PNG, WEBP o AVIF.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("La imagen supera el máximo de 8 MB.");
      return;
    }
    if (previewUrl?.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    const url = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(url);
    const dataUrl = await fileToDataUrl(file);
    setSourceDataUrl(dataUrl);
    resetAnalysis();
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void loadImageFile(file);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) void loadImageFile(file);
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
  }

  async function runAnalysis(file: Blob, name: string) {
    const normalized = normalizeBaseUrl(baseUrl);
    setBaseUrl(normalized);
    setApiBaseUrl(normalized);
    setIsAnalyzing(true);
    setError(null);
    setResult(null);
    setFaceThumbs({});
    try {
      const data = await analyzeImage(normalized, file, name);
      setResult(data);
      // default expansion: first face expanded when multiple
      if (data.faces_detected > 1) {
        setExpanded({ 0: true });
      } else {
        setExpanded({ 0: true });
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Error al analizar la imagen.";
      setError(msg);
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function handleAnalyzeUpload() {
    if (!selectedFile) {
      setError("Selecciona una imagen primero.");
      return;
    }
    await runAnalysis(selectedFile, selectedFile.name || "image.jpg");
  }

  async function handleCapture() {
    const video = videoRef.current;
    if (!video || !cameraReady) {
      setError("La cámara no está lista.");
      return;
    }
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setError("No se pudo capturar la imagen.");
      return;
    }
    ctx.drawImage(video, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.9),
    );
    if (!blob) {
      setError("No se pudo generar la captura.");
      return;
    }
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    if (previewUrl?.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(dataUrl);
    setSourceDataUrl(dataUrl);
    setSelectedFile(null);
    resetAnalysis();
    await runAnalysis(blob, "captura.jpg");
  }

  function clearVideoSelection() {
    setIsLiveAnalyzing(false);
    setVideoFile(null);
    setVideoUrl(null);
    setLiveFrameSize(null);
    setLiveError(null);
    if (videoInputRef.current) videoInputRef.current.value = "";
    resetAnalysis();
  }

  function handleVideoFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    const looksLikeVideo =
      file.type.startsWith("video/") ||
      /\.(mp4|m4v|webm|mov|ogv|ogg)$/i.test(file.name);
    if (!looksLikeVideo) {
      setLiveError("Formato no soportado. Usa MP4, WebM, MOV u OGG.");
      e.target.value = "";
      return;
    }
    setIsLiveAnalyzing(false);
    setLiveFrameSize(null);
    setLiveError(null);
    setVideoFile(file);
    setVideoUrl(URL.createObjectURL(file));
    e.target.value = "";
    resetAnalysis();
  }

  function handleVideoSourceChange(source: VideoSource) {
    if (source === videoSource) return;
    setIsLiveAnalyzing(false);
    setLiveFrameSize(null);
    setLiveError(null);
    resetAnalysis();
    setVideoSource(source);
  }

  function toggleLiveAnalysis() {
    if (isLiveAnalyzing) {
      setIsLiveAnalyzing(false);
      return;
    }
    if (mode !== "video") return;
    if (videoSource === "camera") {
      if (!cameraReady) {
        setLiveError("La cámara aún no está lista para analizar.");
        return;
      }
    } else {
      const video = videoRef.current;
      if (!video || !videoUrl) {
        setLiveError("Selecciona un video primero.");
        return;
      }
      if (video.ended) video.currentTime = 0;
      void video.play().catch(() => undefined);
    }
    setLiveError(null);
    resetAnalysis();
    setLiveFrameSize(null);
    setIsLiveAnalyzing(true);
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream || !cameraReady) {
      setLiveError("La cámara aún no está lista para grabar.");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setLiveError(
        "Este navegador no soporta grabación de video (MediaRecorder).",
      );
      return;
    }
    const candidates = [
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
      "video/mp4",
    ];
    const mimeType = candidates.find((type) =>
      MediaRecorder.isTypeSupported?.(type),
    );
    try {
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined,
      );
      recordedChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordedChunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setLiveError("Error durante la grabación de video.");
        setIsRecording(false);
        mediaRecorderRef.current = null;
      };
      recorder.onstop = () => {
        mediaRecorderRef.current = null;
        setIsRecording(false);
        const chunks = recordedChunksRef.current;
        recordedChunksRef.current = [];
        if (chunks.length === 0) return;
        const type = recorder.mimeType || "video/webm";
        const blob = new Blob(chunks, { type });
        setRecordedVideo({ url: URL.createObjectURL(blob), mimeType: type });
      };
      recorder.start(250);
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      setLiveError(null);
    } catch (err) {
      setLiveError(
        err instanceof Error
          ? `No se pudo iniciar la grabación: ${err.message}`
          : "No se pudo iniciar la grabación.",
      );
    }
  }

  function handleToggleRecording() {
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  }

  function handleModeChange(nextMode: Mode) {
    if (nextMode === mode) return;
    setIsLiveAnalyzing(false);
    setLiveFrameSize(null);
    setLiveError(null);
    if (nextMode === "video" || mode === "video") {
      resetAnalysis();
    }
    setMode(nextMode);
  }

  // build face thumbnails when we have a result + source image
  useEffect(() => {
    let cancelled = false;
    async function buildThumbs() {
      if (
        mode === "video" ||
        !result ||
        !sourceDataUrl ||
        result.faces.length === 0
      ) {
        setFaceThumbs({});
        return;
      }
      const entries: Record<number, string> = {};
      for (let i = 0; i < result.faces.length; i++) {
        const face = result.faces[i];
        try {
          const thumb = await makeFaceThumb(sourceDataUrl, face.region);
          if (thumb) entries[i] = thumb;
        } catch {
          // ignore thumb errors
        }
      }
      if (!cancelled) setFaceThumbs(entries);
    }
    void buildThumbs();
    return () => {
      cancelled = true;
    };
  }, [mode, result, sourceDataUrl]);

  const faces = result?.faces ?? [];
  const multi = faces.length > 1;
  const showSpinner =
    isAnalyzing || (mode === "video" && isLiveAnalyzing && !result);

  const statusColor =
    connStatus === "ok"
      ? "text-emerald-700 bg-emerald-50 border-emerald-200"
      : connStatus === "error"
        ? "text-red-700 bg-red-50 border-red-200"
        : connStatus === "checking"
          ? "text-amber-700 bg-amber-50 border-amber-200"
          : "text-[#5f6f6b] bg-[#f6f8f7] border-[#d9e3e0]";

  const statusLabel =
    connStatus === "ok"
      ? "Conectado"
      : connStatus === "error"
        ? "Sin conexión"
        : connStatus === "checking"
          ? "Comprobando..."
          : "Sin comprobar";

  return (
    <div className="min-h-full w-full">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <header className="mb-6 flex flex-col gap-4 rounded-2xl border border-border bg-surface/90 p-5 shadow-sm backdrop-blur sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2">
            <p className="inline-flex w-fit items-center rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold tracking-wide text-accent-strong">
              DEMO LOCAL · EMOTIEFFLIB
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Reconocimiento de emociones
            </h1>
            <p className="max-w-2xl text-sm leading-6 text-muted">
              Sube una imagen, captura una foto o analiza video en tiempo real
              desde un archivo o la cámara en vivo para detectar rostros y
              estimar emociones.
            </p>
          </div>

          <div className="w-full max-w-xl rounded-xl border border-border bg-surface-muted/60 p-3">
            <label
              htmlFor="backend-url"
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              URL del backend
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="backend-url"
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={DEFAULT_BASE_URL}
                className="min-w-0 flex-1 rounded-lg border border-border-strong bg-white px-3 py-2 text-sm text-foreground outline-none ring-accent/20 transition focus:ring-4"
              />
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={connStatus === "checking"}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent-strong disabled:opacity-60"
              >
                {connStatus === "checking" ? "Probando..." : "Probar"}
              </button>
            </div>
            <div className="mt-2 flex items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 font-medium ${statusColor}`}
              >
                {statusLabel}
              </span>
              {connMessage ? (
                <span className="text-muted">{connMessage}</span>
              ) : null}
            </div>
          </div>
        </header>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Left: input */}
          <section className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-foreground">Entrada</h2>
              <span className="text-xs text-muted">Imagen, foto o video</span>
            </div>

            <div className="mb-5 inline-flex rounded-xl border border-border bg-surface-muted p-1">
              {(
                [
                  { id: "upload", label: "Subir imagen" },
                  { id: "photo", label: "Foto (cámara)" },
                  { id: "video", label: "Video" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleModeChange(tab.id)}
                  className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
                    mode === tab.id
                      ? "bg-white text-accent-strong shadow-sm ring-1 ring-border"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {mode === "upload" && (
              <div className="space-y-4">
                {/* biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop is an enhancement; the file picker below is keyboard accessible. */}
                <div
                  onDrop={handleDrop}
                  onDragOver={handleDragOver}
                  className="rounded-xl border border-dashed border-border-strong bg-surface-muted/50 p-5 text-center"
                >
                  <p className="text-sm font-medium text-foreground">
                    Arrastra una imagen aquí
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    JPG, PNG, WEBP o AVIF · máximo 8 MB
                  </p>
                  <label className="mt-4 inline-flex cursor-pointer items-center rounded-lg border border-border bg-white px-4 py-2 text-sm font-medium text-foreground shadow-sm transition hover:bg-[#f8fbfa]">
                    Seleccionar archivo
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/avif"
                      className="hidden"
                      onChange={handleFileChange}
                    />
                  </label>
                  {selectedFile ? (
                    <p className="mt-3 text-xs text-muted">
                      Archivo:{" "}
                      <span className="font-medium text-foreground">
                        {selectedFile.name}
                      </span>
                    </p>
                  ) : null}
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleAnalyzeUpload}
                    disabled={!selectedFile || isAnalyzing}
                    className="rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-strong disabled:opacity-50"
                  >
                    {isAnalyzing ? "Analizando..." : "Analizar imagen"}
                  </button>
                  {previewUrl ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (previewUrl.startsWith("blob:"))
                          URL.revokeObjectURL(previewUrl);
                        setPreviewUrl(null);
                        setSelectedFile(null);
                        setSourceDataUrl(null);
                        resetAnalysis();
                      }}
                      className="rounded-lg border border-border bg-white px-4 py-2.5 text-sm font-medium text-foreground hover:bg-surface-muted"
                    >
                      Limpiar
                    </button>
                  ) : null}
                </div>
              </div>
            )}

            {mode === "photo" && (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                  <div>
                    <label
                      htmlFor="camera-select-photo"
                      className="mb-1.5 block text-xs font-medium text-muted"
                    >
                      Cámara
                    </label>
                    <select
                      id="camera-select-photo"
                      value={selectedDeviceId}
                      onChange={(e) => setSelectedDeviceId(e.target.value)}
                      className="w-full rounded-lg border border-border-strong bg-white px-3 py-2 text-sm text-foreground outline-none ring-accent/20 focus:ring-4"
                    >
                      {devices.length === 0 ? (
                        <option value="">Cámara predeterminada</option>
                      ) : (
                        devices.map((d, i) => (
                          <option
                            key={d.deviceId || `cam-${i}`}
                            value={d.deviceId}
                          >
                            {d.label || `Cámara ${i + 1}`}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => void refreshDevices()}
                    className="rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium text-foreground hover:bg-surface-muted"
                  >
                    Actualizar cámaras
                  </button>
                </div>

                <div className="overflow-hidden rounded-xl border border-border bg-[#111817]">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="aspect-[4/3] w-full object-contain"
                  />
                </div>
                {cameraError ? (
                  <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                    {cameraError}
                  </p>
                ) : (
                  <p className="text-xs text-muted">
                    {cameraReady
                      ? "Cámara lista. Captura una foto para analizarla."
                      : "Iniciando cámara... (si el navegador lo pide, permite el acceso)."}
                  </p>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleCapture}
                    disabled={!cameraReady || isAnalyzing}
                    className="rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-strong disabled:opacity-50"
                  >
                    {isAnalyzing ? "Analizando..." : "Capturar y analizar"}
                  </button>
                  <span className="text-xs text-muted">
                    La captura se envía como imagen al backend.
                  </span>
                </div>
              </div>
            )}

            {mode === "video" && (
              <div className="space-y-4">
                <div className="inline-flex rounded-xl border border-border bg-surface-muted p-1">
                  {(
                    [
                      { id: "file", label: "Archivo de video" },
                      { id: "camera", label: "Cámara en vivo" },
                    ] as const
                  ).map((source) => (
                    <button
                      key={source.id}
                      type="button"
                      onClick={() => handleVideoSourceChange(source.id)}
                      className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                        videoSource === source.id
                          ? "bg-white text-accent-strong shadow-sm ring-1 ring-border"
                          : "text-muted hover:text-foreground"
                      }`}
                    >
                      {source.label}
                    </button>
                  ))}
                </div>

                {videoSource === "file" && (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-dashed border-border-strong bg-surface-muted/50 p-4 text-center">
                      <p className="text-sm font-medium text-foreground">
                        Sube un video para analizarlo mientras se reproduce
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        MP4, WebM, MOV u OGG · un frame a la vez en tiempo real
                      </p>
                      <label className="mt-3 inline-flex cursor-pointer items-center rounded-lg border border-border bg-white px-4 py-2 text-sm font-medium text-foreground shadow-sm transition hover:bg-[#f8fbfa]">
                        Seleccionar video
                        <input
                          ref={videoInputRef}
                          type="file"
                          accept={VIDEO_ACCEPT}
                          className="hidden"
                          onChange={handleVideoFileChange}
                        />
                      </label>
                      {videoFile ? (
                        <p className="mt-3 text-xs text-muted">
                          Archivo:{" "}
                          <span className="font-medium text-foreground">
                            {videoFile.name}
                          </span>{" "}
                          · {(videoFile.size / (1024 * 1024)).toFixed(1)} MB
                        </p>
                      ) : null}
                    </div>

                    {videoUrl ? (
                      <>
                        <div className="relative overflow-hidden rounded-xl border border-border bg-[#111817]">
                          {/* biome-ignore lint/a11y/useMediaCaption: el video lo sube el usuario y no incluye pista de subtítulos. */}
                          <video
                            ref={videoRef}
                            src={videoUrl}
                            controls
                            playsInline
                            className="aspect-[4/3] w-full object-contain"
                            onEnded={() => setIsLiveAnalyzing(false)}
                            onError={() => {
                              setIsLiveAnalyzing(false);
                              setLiveError(
                                "No se pudo reproducir el video seleccionado (códec no soportado por el navegador).",
                              );
                            }}
                          />
                          <canvas
                            ref={overlayRef}
                            className="pointer-events-none absolute inset-0 h-full w-full"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={toggleLiveAnalysis}
                            className="rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-strong"
                          >
                            {isLiveAnalyzing
                              ? "Pausar análisis"
                              : "Iniciar análisis en tiempo real"}
                          </button>
                          <button
                            type="button"
                            onClick={clearVideoSelection}
                            className="rounded-lg border border-border bg-white px-4 py-2.5 text-sm font-medium text-foreground hover:bg-surface-muted"
                          >
                            Quitar video
                          </button>
                          <span className="text-xs text-muted">
                            {isLiveAnalyzing
                              ? "Analizando el video mientras se reproduce."
                              : "El video se analiza mientras se reproduce; puedes pausar o mover la línea de tiempo."}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="flex min-h-[160px] items-center justify-center rounded-xl border border-border bg-[#f3f6f5] px-6 text-center text-sm text-muted">
                        Selecciona un video para verlo y analizarlo aquí.
                      </div>
                    )}
                  </div>
                )}

                {videoSource === "camera" && (
                  <div className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                      <div>
                        <label
                          htmlFor="camera-select-video"
                          className="mb-1.5 block text-xs font-medium text-muted"
                        >
                          Cámara
                        </label>
                        <select
                          id="camera-select-video"
                          value={selectedDeviceId}
                          onChange={(e) => setSelectedDeviceId(e.target.value)}
                          className="w-full rounded-lg border border-border-strong bg-white px-3 py-2 text-sm text-foreground outline-none ring-accent/20 focus:ring-4"
                        >
                          {devices.length === 0 ? (
                            <option value="">Cámara predeterminada</option>
                          ) : (
                            devices.map((d, i) => (
                              <option
                                key={d.deviceId || `cam-v-${i}`}
                                value={d.deviceId}
                              >
                                {d.label || `Cámara ${i + 1}`}
                              </option>
                            ))
                          )}
                        </select>
                      </div>
                      <button
                        type="button"
                        onClick={() => void refreshDevices()}
                        className="rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium text-foreground hover:bg-surface-muted"
                      >
                        Actualizar cámaras
                      </button>
                    </div>

                    <div className="relative overflow-hidden rounded-xl border border-border bg-[#111817]">
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="aspect-[4/3] w-full object-contain"
                      />
                      <canvas
                        ref={overlayRef}
                        className="pointer-events-none absolute inset-0 h-full w-full"
                      />
                      {isRecording ? (
                        <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-red-600/90 px-2.5 py-1 text-[11px] font-semibold text-white">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
                          Grabando
                        </span>
                      ) : null}
                    </div>
                    {cameraError ? (
                      <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                        {cameraError}
                      </p>
                    ) : (
                      <p className="text-xs text-muted">
                        {cameraReady
                          ? "Cámara lista. Puedes analizar en tiempo real y grabar el video de forma independiente."
                          : "Iniciando cámara... (si el navegador lo pide, permite el acceso)."}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={toggleLiveAnalysis}
                        disabled={!cameraReady}
                        className="rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-strong disabled:opacity-50"
                      >
                        {isLiveAnalyzing
                          ? "Detener análisis"
                          : "Iniciar análisis en vivo"}
                      </button>
                      <button
                        type="button"
                        onClick={handleToggleRecording}
                        disabled={!cameraReady}
                        className={`rounded-lg px-4 py-2.5 text-sm font-medium transition disabled:opacity-50 ${
                          isRecording
                            ? "bg-red-600 text-white hover:bg-red-700"
                            : "border border-border bg-white text-foreground hover:bg-surface-muted"
                        }`}
                      >
                        {isRecording ? "Detener grabación" : "Grabar"}
                      </button>
                      {recordedVideo ? (
                        <a
                          href={recordedVideo.url}
                          download={`grabacion-emociones.${recordedVideo.mimeType.includes("mp4") ? "mp4" : "webm"}`}
                          className="rounded-lg border border-accent/40 bg-accent-soft px-4 py-2.5 text-sm font-medium text-accent-strong transition hover:bg-accent/15"
                        >
                          Descargar grabación
                        </a>
                      ) : null}
                    </div>
                  </div>
                )}

                {liveError ? (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    {liveError}
                  </p>
                ) : null}
              </div>
            )}

            {/* Preview */}
            <div className="mt-6">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-foreground">
                  Vista previa
                </h3>
                {result ? (
                  <span className="text-xs text-muted">
                    {result.faces_detected} rostro(s) ·{" "}
                    {result.latency_ms.toFixed(0)} ms
                  </span>
                ) : null}
              </div>
              <div className="relative overflow-hidden rounded-xl border border-border bg-[#f3f6f5]">
                {previewUrl ? (
                  // biome-ignore lint/performance/noImgElement: local blob/data preview URLs cannot be optimized by next/image.
                  <img
                    src={previewUrl}
                    alt="Vista previa de la imagen seleccionada"
                    className="max-h-[420px] w-full object-contain"
                  />
                ) : (
                  <div className="flex min-h-[260px] items-center justify-center px-6 text-center text-sm text-muted">
                    {mode === "upload"
                      ? "Selecciona una imagen para ver la vista previa."
                      : mode === "photo"
                        ? "La captura aparecerá aquí después de tomar la foto."
                        : "El video y su análisis en tiempo real se muestran arriba; los resultados aparecen a la derecha."}
                  </div>
                )}
              </div>
            </div>

            {error ? (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                <p className="font-medium">No se pudo completar la acción</p>
                <p className="mt-1 text-red-700/90">{error}</p>
              </div>
            ) : null}
          </section>

          {/* Right: results */}
          <section className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-foreground">
                Resultados
              </h2>
              {result ? (
                <span className="rounded-full bg-surface-muted px-2.5 py-1 text-xs font-medium text-muted">
                  Modelo: EmotiEffLib
                </span>
              ) : null}
            </div>

            {mode === "video" && isLiveAnalyzing ? (
              <div className="mb-3 flex items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft/60 px-3 py-2 text-xs font-medium text-accent-strong">
                <span className="h-2 w-2 animate-pulse rounded-full bg-accent-strong" />
                Análisis en tiempo real activo
                {result
                  ? ` · ${result.latency_ms.toFixed(0)} ms por frame`
                  : ""}
              </div>
            ) : null}

            {showSpinner ? (
              <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-border bg-surface-muted/40 px-6 text-center">
                <div className="mb-3 h-9 w-9 animate-spin rounded-full border-2 border-accent/20 border-t-accent" />
                <p className="text-sm font-medium text-foreground">
                  {mode === "video"
                    ? "Analizando video en tiempo real..."
                    : "Analizando imagen..."}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {mode === "video"
                    ? "El primer resultado aparecerá en cuanto el video se esté reproduciendo."
                    : "Esto puede tardar unos segundos la primera vez."}
                </p>
              </div>
            ) : null}

            {!showSpinner && !result ? (
              <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface-muted/30 px-6 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="h-6 w-6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M15.5 8.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM8.5 8.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM8 14s1.5 2 4 2 4-2 4-2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z"
                    />
                  </svg>
                </div>
                <p className="text-sm font-medium text-foreground">
                  Aún no hay resultados
                </p>
                <p className="mt-1 max-w-sm text-xs leading-5 text-muted">
                  Sube una imagen, captura una foto o inicia el análisis de
                  video para ver las emociones detectadas.
                </p>
              </div>
            ) : null}

            {!showSpinner && result && result.faces_detected === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-4">
                <p className="text-sm font-medium text-amber-900">
                  No se detectaron rostros
                </p>
                <p className="mt-1 text-sm text-amber-800">
                  Prueba con una imagen donde la cara esté de frente, con buena
                  luz y sin obstrucciones.
                </p>
              </div>
            ) : null}

            {!showSpinner && result && faces.length > 0 ? (
              <div className="space-y-4">
                <p className="text-sm text-muted">
                  {multi
                    ? "Se detectaron varias personas. Haz clic en una fila para ver el detalle de emociones."
                    : "Emoción predominante resaltada. Se muestran todas las emociones detectadas."}
                </p>

                <div className="space-y-3">
                  {faces.map((face, index) => {
                    const dom = dominantKey(face);
                    const conf = confidenceFor(face);
                    const isOpen = !!expanded[index] || (!multi && true);
                    const thumb = faceThumbs[index];

                    return (
                      <div
                        key={`face-${face.region.x}-${face.region.y}-${face.region.w}-${face.region.h}`}
                        className="overflow-hidden rounded-xl border border-border bg-white"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            multi
                              ? setExpanded((prev) => ({
                                  ...prev,
                                  [index]: !prev[index],
                                }))
                              : undefined
                          }
                          className={`flex w-full items-center gap-3 px-4 py-3 text-left ${
                            multi
                              ? "hover:bg-surface-muted/50"
                              : "cursor-default"
                          }`}
                          aria-expanded={isOpen}
                        >
                          {multi ? (
                            <div className="h-12 w-12 flex-none overflow-hidden rounded-full border border-border bg-surface-muted">
                              {thumb ? (
                                // biome-ignore lint/performance/noImgElement: face crop is a generated data URL, not a remote asset.
                                <img
                                  src={thumb}
                                  alt={`Rostro ${index + 1}`}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-[10px] font-medium text-muted">
                                  #{index + 1}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent-strong">
                              1
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <p className="text-xs font-medium uppercase tracking-wide text-muted">
                                {multi
                                  ? `Persona ${index + 1}`
                                  : "Persona detectada"}
                              </p>
                              {multi ? (
                                <span className="text-xs text-muted">
                                  {isOpen ? "Ocultar detalle" : "Ver detalle"}
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                              <span className="text-lg font-semibold text-accent-strong">
                                {emotionLabel(dom)}
                              </span>
                              <span className="text-sm font-medium text-foreground">
                                {formatPercent(conf)}
                              </span>
                              <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent-strong">
                                Predominante
                              </span>
                            </div>
                          </div>

                          {multi ? (
                            <svg
                              aria-hidden="true"
                              viewBox="0 0 20 20"
                              className={`h-5 w-5 flex-none text-muted transition-transform ${isOpen ? "rotate-180" : ""}`}
                              fill="currentColor"
                            >
                              <path
                                fillRule="evenodd"
                                d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.51a.75.75 0 0 1-1.08 0l-4.25-4.51a.75.75 0 0 1 .02-1.06Z"
                                clipRule="evenodd"
                              />
                            </svg>
                          ) : null}
                        </button>

                        {isOpen ? (
                          <div className="border-t border-border bg-[#fbfcfc] px-4 py-4">
                            <div className="space-y-3">
                              {EMOTIONS.map((key) => {
                                const value = Number(face.scores[key] ?? 0);
                                const isDominant = key === dom;
                                return (
                                  <div
                                    key={key}
                                    className="grid grid-cols-[120px_1fr_72px] items-center gap-3"
                                  >
                                    <div
                                      className={`text-sm ${
                                        isDominant
                                          ? "font-semibold text-accent-strong"
                                          : "text-foreground"
                                      }`}
                                    >
                                      {emotionLabel(key)}
                                    </div>
                                    <div className="h-2.5 overflow-hidden rounded-full bg-[#e6ecea]">
                                      <div
                                        className={`h-full rounded-full transition-all ${
                                          isDominant
                                            ? "bg-accent-strong"
                                            : "bg-accent/45"
                                        }`}
                                        style={{
                                          width: `${Math.max(0, Math.min(100, value))}%`,
                                        }}
                                      />
                                    </div>
                                    <div
                                      className={`text-right tabular-nums ${
                                        isDominant
                                          ? "text-[15px] font-semibold text-accent-strong"
                                          : "text-sm text-muted"
                                      }`}
                                    >
                                      {formatPercent(value)}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </section>
        </div>

        <footer className="mt-6 px-1 text-xs text-muted">
          <p>
            Consejo: para mejores resultados usa una foto con buena iluminación
            y el rostro de frente.
          </p>
        </footer>
      </div>
    </div>
  );
}
