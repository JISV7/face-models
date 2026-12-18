import { EMOTION_KEYS, type EmotionKey, type FaceResult } from '@/lib/api'

export const EMOTION_LABELS: Record<EmotionKey, string> = {
  happy: 'Alegría',
  angry: 'Enfado',
  disgust: 'Asco',
  fear: 'Miedo',
  sad: 'Tristeza',
  surprise: 'Sorpresa',
  neutral: 'Neutral',
}

/**
 * Paleta categórica (skill dataviz, paleta de referencia sin el naranja).
 * El color sigue a la emoción, nunca a su posición en la lista. Como siete
 * tonos no pueden separarse en todos los pares, el color nunca va solo: cada
 * barra y cada segmento llevan su nombre en texto o en la etiqueta accesible.
 * Los valores viven en index.css como --emotion-* (claro y oscuro).
 */
export const EMOTION_COLOR_VAR: Record<EmotionKey, string> = {
  happy: 'var(--emotion-happy)',
  angry: 'var(--emotion-angry)',
  disgust: 'var(--emotion-disgust)',
  fear: 'var(--emotion-fear)',
  sad: 'var(--emotion-sad)',
  surprise: 'var(--emotion-surprise)',
  neutral: 'var(--emotion-neutral)',
}

/** Color de texto legible sobre cada color de emoción (etiquetas de los recuadros). */
export const EMOTION_ON_COLOR: Record<EmotionKey, string> = {
  happy: 'var(--emotion-happy-ink)',
  angry: 'var(--emotion-angry-ink)',
  disgust: 'var(--emotion-disgust-ink)',
  fear: 'var(--emotion-fear-ink)',
  sad: 'var(--emotion-sad-ink)',
  surprise: 'var(--emotion-surprise-ink)',
  neutral: 'var(--emotion-neutral-ink)',
}

/** Por debajo de este porcentaje el resultado se marca como poco claro. */
export const LOW_CONFIDENCE_THRESHOLD = 70

export function emotionLabel(key: string): string {
  return EMOTION_LABELS[key as EmotionKey] ?? key
}

const percentFormat = new Intl.NumberFormat('es', {
  maximumFractionDigits: 1,
  minimumFractionDigits: 0,
})

export function formatPercent(value: number): string {
  return `${percentFormat.format(value)}\u00a0%`
}

const msFormat = new Intl.NumberFormat('es', { maximumFractionDigits: 0 })

export function formatMs(value: number): string {
  return `${msFormat.format(value)}\u00a0ms`
}

export interface ScoreEntry {
  key: EmotionKey
  value: number
}

/**
 * Puntuaciones ordenadas de mayor a menor. Las que redondean a 0 % se
 * devuelven aparte para agruparlas en una sola línea.
 */
export function splitScores(face: FaceResult): { visible: ScoreEntry[]; zero: ScoreEntry[] } {
  const entries = EMOTION_KEYS.map((key) => ({ key, value: face.scores[key] ?? 0 })).toSorted(
    (a, b) => b.value - a.value,
  )
  const visible: ScoreEntry[] = []
  const zero: ScoreEntry[] = []
  for (const entry of entries) {
    if (entry.value < 0.05) zero.push(entry)
    else visible.push(entry)
  }
  return { visible, zero }
}

/** Emoción dominante más frecuente entre varios rostros (empate: mayor confianza media). */
export function mostCommonEmotion(faces: FaceResult[]): EmotionKey | null {
  if (faces.length === 0) return null
  const counts = new Map<EmotionKey, { n: number; conf: number }>()
  for (const face of faces) {
    const current = counts.get(face.dominant_emotion) ?? { n: 0, conf: 0 }
    counts.set(face.dominant_emotion, { n: current.n + 1, conf: current.conf + face.confidence })
  }
  let best: EmotionKey | null = null
  let bestN = -1
  let bestConf = -1
  for (const [key, { n, conf }] of counts) {
    if (n > bestN || (n === bestN && conf > bestConf)) {
      best = key
      bestN = n
      bestConf = conf
    }
  }
  return best
}
