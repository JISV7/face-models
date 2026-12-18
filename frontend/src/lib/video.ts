/** Utilidades de video: validación, captura de fotogramas y formato de tiempo. */

export const VIDEO_ACCEPT = '.mp4,.webm,.mov,video/mp4,video/webm,video/quicktime'
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024

const VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov'])

/** Valida tipo y tamaño. Devuelve un mensaje en español o null. */
export function validateVideoFile(file: File): string | null {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  const typeOk = file.type ? VIDEO_TYPES.has(file.type) : VIDEO_EXTS.has(ext)
  if (!typeOk) return 'Formato no admitido. Usa un video MP4, WebM o MOV.'
  if (file.size === 0) return 'El archivo está vacío. Elige otro video.'
  if (file.size > MAX_VIDEO_BYTES) {
    return 'El video supera el máximo de 200\u00a0MB. Usa un video más corto o ligero.'
  }
  return null
}

export const UNPLAYABLE_VIDEO_MESSAGE =
  'No se pudo reproducir el video: puede estar dañado o usar un códec que el navegador no admite. Prueba con MP4 (H.264) o WebM.'

/** Lado mayor de los fotogramas enviados: el backend los reduce a 1024 px de todos modos. */
const FRAME_MAX_SIDE = 1280

export interface CapturedFrame {
  blob: Blob
  width: number
  height: number
}

let sharedCanvas: HTMLCanvasElement | null = null

/** Captura el fotograma actual de un <video> como JPEG, sin salir del navegador. */
export async function captureFrame(video: HTMLVideoElement): Promise<CapturedFrame | null> {
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (!vw || !vh) return null
  const scale = Math.min(1, FRAME_MAX_SIDE / Math.max(vw, vh))
  const width = Math.max(1, Math.round(vw * scale))
  const height = Math.max(1, Math.round(vh * scale))

  sharedCanvas ??= document.createElement('canvas')
  const canvas = sharedCanvas
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(video, 0, 0, width, height)

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.85),
  )
  return blob ? { blob, width, height } : null
}

/** 75 -> "1:15" */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
