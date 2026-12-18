/**
 * Cliente de la API del backend (FastAPI + DeepFace en Colab).
 *
 * Contrato (no cambiar):
 *  - GET  /health          -> {"status":"ok","model":"deepface"}
 *  - POST /api/v1/analyze  (multipart, campo "file") -> AnalyzeResponse
 */

export const EMOTION_KEYS = [
  'angry',
  'disgust',
  'fear',
  'happy',
  'sad',
  'surprise',
  'neutral',
] as const

export type EmotionKey = (typeof EMOTION_KEYS)[number]

export interface FaceRegion {
  x: number
  y: number
  w: number
  h: number
}

export interface FaceResult {
  dominant_emotion: EmotionKey
  confidence: number
  scores: Record<EmotionKey, number>
  region: FaceRegion
}

export interface AnalyzeResponse {
  faces_detected: number
  latency_ms: number
  faces: FaceResult[]
}

/** Lado mayor (px) al que el backend reduce la imagen; `region` viene en esa escala. */
export const BACKEND_MAX_SIDE = 1024

export const HEALTH_TIMEOUT_MS = 10_000
/** Amplio: el primer análisis descarga los pesos del modelo en Colab. */
export const ANALYZE_TIMEOUT_MS = 120_000

/**
 * - `unreachable`: red, timeout, 404, 502, 503, 504 (y 530 de Cloudflare cuando
 *   el túnel ya no existe). Se abre el diálogo de URL.
 * - `request`: 400, 413, 500 y otros códigos. Se muestra en pantalla.
 * - `aborted`: cancelada por la propia interfaz; se ignora.
 */
export type ApiErrorKind = 'unreachable' | 'request' | 'aborted'

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  readonly status: number | null

  constructor(kind: ApiErrorKind, message: string, status: number | null = null) {
    super(message)
    this.name = 'ApiError'
    this.kind = kind
    this.status = status
  }
}

export const UNREACHABLE_MESSAGE =
  'Servidor de Colab inaccesible: pega la nueva URL del túnel'

const UNREACHABLE_STATUSES = new Set([404, 502, 503, 504, 530])

function messageForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'La imagen no es válida o está dañada. Usa un archivo JPG, PNG o WebP.'
    case 413:
      return 'La imagen supera el máximo de 8\u00a0MB. Usa una imagen más ligera.'
    case 500:
      return 'El servidor no pudo analizar la imagen. Inténtalo de nuevo.'
    default:
      return `El servidor respondió con un error (${status}). Inténtalo de nuevo.`
  }
}

async function request(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout

  let res: Response
  try {
    res = await fetch(url, { ...init, signal: combined })
  } catch {
    if (signal?.aborted) throw new ApiError('aborted', 'Petición cancelada.')
    // Timeout, o TypeError por fallo de red, DNS o CORS (un túnel caído no envía
    // cabeceras CORS): en todos los casos el servidor es inaccesible.
    throw new ApiError('unreachable', UNREACHABLE_MESSAGE)
  }

  if (res.ok) return res
  if (UNREACHABLE_STATUSES.has(res.status)) {
    throw new ApiError('unreachable', UNREACHABLE_MESSAGE, res.status)
  }
  throw new ApiError('request', messageForStatus(res.status), res.status)
}

async function readJson<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T
  } catch {
    // Una respuesta 200 que no es JSON suele ser una página intermedia, no nuestra API.
    throw new ApiError('unreachable', UNREACHABLE_MESSAGE, res.status)
  }
}

export async function checkHealth(baseUrl: string, signal?: AbortSignal): Promise<void> {
  const res = await request(`${baseUrl}/health`, { method: 'GET' }, HEALTH_TIMEOUT_MS, signal)
  const data = await readJson<{ status?: unknown }>(res)
  if (data.status !== 'ok') {
    throw new ApiError(
      'unreachable',
      'La URL responde, pero no es el servidor de detección de emociones.',
      res.status,
    )
  }
}

export async function analyzeImage(
  baseUrl: string,
  image: Blob,
  filename: string,
  signal?: AbortSignal,
): Promise<AnalyzeResponse> {
  const body = new FormData()
  body.append('file', image, filename)
  const res = await request(
    `${baseUrl}/api/v1/analyze`,
    { method: 'POST', body },
    ANALYZE_TIMEOUT_MS,
    signal,
  )
  return readJson<AnalyzeResponse>(res)
}
