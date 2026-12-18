import { BACKEND_MAX_SIDE, type FaceRegion } from '@/lib/api'

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const IMAGE_ACCEPT = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp'
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024

const EXTENSION_TYPES: Record<string, (typeof IMAGE_TYPES)[number]> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
}

/** Tipo MIME admitido del archivo, o null. Algunos sistemas no informan `file.type`. */
export function imageTypeOf(file: File): (typeof IMAGE_TYPES)[number] | null {
  if ((IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return file.type as (typeof IMAGE_TYPES)[number]
  }
  if (file.type) return null
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  return EXTENSION_TYPES[ext] ?? null
}

/** Valida tipo y tamaño. Devuelve un mensaje de error en español o null. */
export function validateImageFile(file: File): string | null {
  if (!imageTypeOf(file)) {
    return 'Formato no admitido. Usa una imagen JPG, PNG o WebP.'
  }
  if (file.size === 0) {
    return 'El archivo está vacío. Elige otra imagen.'
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return 'La imagen supera el máximo de 8\u00a0MB. Usa una imagen más ligera.'
  }
  return null
}

export interface LoadedImage {
  url: string
  width: number
  height: number
  bitmap: ImageBitmap
}

export const CORRUPT_IMAGE_MESSAGE =
  'No se pudo leer la imagen: el archivo parece dañado. Prueba con otra.'

/**
 * Decodifica la imagen en el navegador antes de enviarla. Así un archivo
 * dañado da un error claro en pantalla en lugar de fallar en silencio.
 */
export async function loadImage(file: Blob): Promise<LoadedImage> {
  let bitmap: ImageBitmap
  try {
    // "from-image" respeta la orientación EXIF, igual que <img> y que OpenCV en el backend.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error(CORRUPT_IMAGE_MESSAGE)
  }
  if (bitmap.width === 0 || bitmap.height === 0) {
    bitmap.close()
    throw new Error(CORRUPT_IMAGE_MESSAGE)
  }
  return {
    url: URL.createObjectURL(file),
    width: bitmap.width,
    height: bitmap.height,
    bitmap,
  }
}

export function releaseImage(image: LoadedImage | null): void {
  if (!image) return
  URL.revokeObjectURL(image.url)
  image.bitmap.close()
}

/**
 * Tamaño de la imagen tal como la analiza el backend: reduce el lado mayor a
 * 1024 px con `int(lado * escala)`, igual que `_resize_if_needed` en app.py.
 */
export function backendSize(width: number, height: number): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= BACKEND_MAX_SIDE) return { width, height }
  const scale = BACKEND_MAX_SIDE / longest
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  }
}

/** Región en porcentajes (0–100) de la imagen, recortada a sus bordes. */
export interface RegionPercent {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Convierte una región del backend (en la escala de 1024 px) a porcentajes
 * de la imagen real, válidos para cualquier tamaño de visualización.
 */
export function regionToPercent(
  region: FaceRegion,
  imageWidth: number,
  imageHeight: number,
): RegionPercent {
  const size = backendSize(imageWidth, imageHeight)
  const clamp = (v: number) => Math.min(100, Math.max(0, v))
  const left = clamp((region.x / size.width) * 100)
  const top = clamp((region.y / size.height) * 100)
  const right = clamp(((region.x + region.w) / size.width) * 100)
  const bottom = clamp(((region.y + region.h) / size.height) * 100)
  return { left, top, width: right - left, height: bottom - top }
}

/** Miniaturas cuadradas de cada rostro, recortadas de la imagen ya decodificada. */
export async function cropFaces(
  bitmap: ImageBitmap,
  regions: FaceRegion[],
  size = 96,
): Promise<string[]> {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return regions.map(() => '')

  const results: string[] = []
  for (const region of regions) {
    const p = regionToPercent(region, bitmap.width, bitmap.height)
    const x = (p.left / 100) * bitmap.width
    const y = (p.top / 100) * bitmap.height
    const w = (p.width / 100) * bitmap.width
    const h = (p.height / 100) * bitmap.height
    // Recorte cuadrado centrado en el rostro, con un poco de margen.
    const side = Math.max(w, h) * 1.2
    const sx = Math.max(0, Math.min(bitmap.width - side, x + w / 2 - side / 2))
    const sy = Math.max(0, Math.min(bitmap.height - side, y + h / 2 - side / 2))
    ctx.clearRect(0, 0, size, size)
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size)
    results.push(canvas.toDataURL('image/jpeg', 0.85))
  }
  return results
}
