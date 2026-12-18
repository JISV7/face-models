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
// Backend resizes images so the longest side is at most 1024 before analysis.
const BACKEND_MAX_IMAGE_SIDE = 1024;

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
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  // load base url from storage
  useEffect(() => {
    setBaseUrl(getApiBaseUrl());
  }, []);

  // cleanup object URL
  useEffect(() => {
    return () => {
      if (previewUrl?.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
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

  // Manage camera lifecycle by mode / selected device.
  useEffect(() => {
    if (mode !== "photo" && mode !== "video") {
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
  }, [mode, selectedDeviceId, stopCamera]);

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

  // build face thumbnails when we have a result + source image
  useEffect(() => {
    let cancelled = false;
    async function buildThumbs() {
      if (!result || !sourceDataUrl || result.faces.length === 0) {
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
  }, [result, sourceDataUrl]);

  const faces = result?.faces ?? [];
  const multi = faces.length > 1;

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
              DEMO LOCAL · DEEPFACE
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Reconocimiento de emociones
            </h1>
            <p className="max-w-2xl text-sm leading-6 text-muted">
              Sube una imagen o captura una foto para detectar rostros y estimar
              emociones. El modo video muestra la interfaz de cámara (sin
              análisis por ahora).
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
                  onClick={() => setMode(tab.id)}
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
                <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                  <div>
                    <p className="text-sm font-medium text-amber-900">
                      Modo video (solo GUI)
                    </p>
                    <p className="mt-0.5 text-xs text-amber-800">
                      La interfaz está lista, pero el análisis de video no está
                      habilitado por ahora.
                    </p>
                  </div>
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                    Próximamente
                  </span>
                </div>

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
                    Vista previa de cámara. El análisis por video se agregará
                    después.
                  </p>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled
                    className="rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white opacity-50"
                    title="Disponible próximamente"
                  >
                    Iniciar grabación
                  </button>
                  <button
                    type="button"
                    disabled
                    className="rounded-lg border border-border bg-white px-4 py-2.5 text-sm font-medium text-foreground opacity-50"
                  >
                    Detener
                  </button>
                </div>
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
                        : "La vista previa de la cámara se muestra arriba (modo video: solo GUI)."}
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
                  Modelo: DeepFace
                </span>
              ) : null}
            </div>

            {isAnalyzing ? (
              <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-border bg-surface-muted/40 px-6 text-center">
                <div className="mb-3 h-9 w-9 animate-spin rounded-full border-2 border-accent/20 border-t-accent" />
                <p className="text-sm font-medium text-foreground">
                  Analizando imagen...
                </p>
                <p className="mt-1 text-xs text-muted">
                  Esto puede tardar unos segundos la primera vez.
                </p>
              </div>
            ) : null}

            {!isAnalyzing && !result ? (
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
                  Sube una imagen o captura una foto y presiona analizar para
                  ver las emociones detectadas.
                </p>
              </div>
            ) : null}

            {!isAnalyzing && result && result.faces_detected === 0 ? (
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

            {!isAnalyzing && result && faces.length > 0 ? (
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
                        key={`face-${index}-${face.region.x}-${face.region.y}`}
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
