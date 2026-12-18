import { memo, useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'

import type { FaceResult } from '@/lib/api'
import {
  EMOTION_COLOR_VAR,
  LOW_CONFIDENCE_THRESHOLD,
  emotionLabel,
  formatPercent,
  splitScores,
} from '@/lib/emotions'
import { cn } from '@/lib/utils'

interface EmotionResultProps {
  face: FaceResult
  /** Número del rostro cuando hay varios. */
  faceNumber?: number
  className?: string
}

/** Emoción dominante, confianza y las 7 puntuaciones ordenadas. */
export const EmotionResult = memo(function EmotionResult({
  face,
  faceNumber,
  className,
}: EmotionResultProps) {
  const { visible, zero } = splitScores(face)
  // Las barras crecen desde 0 al aparecer; después solo se animan los cambios de valor.
  const [grown, setGrown] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setGrown(true))
    return () => cancelAnimationFrame(id)
  }, [])
  const unclear = face.confidence < LOW_CONFIDENCE_THRESHOLD
  const dominant = emotionLabel(face.dominant_emotion)

  return (
    <div className={cn('grid gap-4', className)}>
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {faceNumber ? `Rostro ${faceNumber} · emoción dominante` : 'Emoción dominante'}
          </p>
          <p className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <span
              className="size-3 shrink-0 rounded-full"
              style={{ backgroundColor: EMOTION_COLOR_VAR[face.dominant_emotion] }}
              aria-hidden="true"
            />
            <span className="truncate">{dominant}</span>
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Confianza
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
            {formatPercent(face.confidence)}
          </p>
        </div>
      </div>

      {unclear ? (
        <div
          role="note"
          className="flex gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">Resultado poco claro</p>
            <p className="text-amber-900/80 dark:text-amber-200/80">
              Usa una foto de frente para un resultado más preciso.
            </p>
          </div>
        </div>
      ) : null}

      <ul className="grid gap-2.5" aria-label="Puntuación de cada emoción">
        {visible.map(({ key, value }) => (
          <li key={key} className="grid grid-cols-[5.5rem_1fr_3.75rem] items-center gap-3 text-sm">
            <span className="truncate">{emotionLabel(key)}</span>
            <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <span
                className="block h-full origin-left rounded-full transition-transform duration-500 ease-out"
                style={{
                  backgroundColor: EMOTION_COLOR_VAR[key],
                  transform: `scaleX(${grown ? Math.min(100, value) / 100 : 0})`,
                }}
              />
            </span>
            <span className="text-right text-muted-foreground tabular-nums">
              {formatPercent(value)}
            </span>
          </li>
        ))}
      </ul>

      {zero.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          <span className="tabular-nums">0&nbsp;%</span>: {zero.map((z) => emotionLabel(z.key)).join(', ')}
        </p>
      ) : null}
    </div>
  )
})
