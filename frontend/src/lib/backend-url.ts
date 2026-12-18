/**
 * Persistencia y validación de la URL del backend (túnel de Colab).
 *
 * Se guarda en localStorage bajo la clave `emotion_api_base_url` con un esquema
 * versionado: `{"v":1,"url":"https://…"}`. Si existe un valor antiguo en texto
 * plano, se migra al leerlo.
 */

export const STORAGE_KEY = 'emotion_api_base_url'
const SCHEMA_VERSION = 1

interface StoredBackendUrl {
  v: typeof SCHEMA_VERSION
  url: string
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])
const TRAILING_SLASHES = /\/+$/

export type UrlValidation =
  | { ok: true; url: string }
  | { ok: false; error: string }

/** Quita espacios y barras finales. */
export function normalizeBackendUrl(raw: string): string {
  return raw.trim().replace(TRAILING_SLASHES, '')
}

/**
 * Exige https://, salvo http://localhost y http://127.0.0.1 para pruebas
 * locales. Devuelve la URL normalizada o un mensaje de error en español.
 */
export function validateBackendUrl(raw: string): UrlValidation {
  const url = normalizeBackendUrl(raw)
  if (!url) {
    return { ok: false, error: 'Pega la URL del servidor.' }
  }

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return {
      ok: false,
      error: 'La URL no es válida. Ejemplo: https://ejemplo.trycloudflare.com',
    }
  }

  if (parsed.search || parsed.hash) {
    return { ok: false, error: 'La URL no debe incluir parámetros ni “#”.' }
  }

  const isLocal = LOCAL_HOSTS.has(parsed.hostname)
  if (parsed.protocol === 'https:') return { ok: true, url }
  if (parsed.protocol === 'http:' && isLocal) return { ok: true, url }
  if (parsed.protocol === 'http:') {
    return {
      ok: false,
      error:
        'La URL debe empezar por https:// (http:// solo se permite con localhost o 127.0.0.1).',
    }
  }
  return { ok: false, error: 'La URL debe empezar por https://' }
}

export function loadBackendUrl(): string | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null

    if (raw.startsWith('{')) {
      const data = JSON.parse(raw) as Partial<StoredBackendUrl>
      if (data.v !== SCHEMA_VERSION || typeof data.url !== 'string') return null
      const check = validateBackendUrl(data.url)
      return check.ok ? check.url : null
    }

    // Migración: valor antiguo guardado como texto plano.
    const check = validateBackendUrl(raw)
    if (!check.ok) return null
    saveBackendUrl(check.url)
    return check.url
  } catch {
    return null
  }
}

export function saveBackendUrl(url: string): void {
  try {
    const data: StoredBackendUrl = { v: SCHEMA_VERSION, url }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch {
    // localStorage puede fallar en modo privado o sin cuota; la URL sigue en memoria.
  }
}
