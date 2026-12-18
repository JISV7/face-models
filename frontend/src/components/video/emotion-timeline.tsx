import { memo, type CSSProperties } from 'react'

import type { TimelineEntry } from '@/hooks/use-frame-analyzer'
import type { EmotionKey } from '@/lib/api'
import { EMOTION_COLOR_VAR, emotionLabel, formatPercent } from '@/lib/emotions'
import { formatClock } from '@/lib/video'
import { cn } from '@/lib/utils'

interface EmotionTimelineProps {
  /** Segundo inicial de la ventana visible (0 en archivos; ventana móvil en cámara). */
  start: number
  /** Número de segundos visibles. */
  length: number
  entries: Record<number, TimelineEntry>
  current?: number
  /** Si se indica, cada segundo es un botón que salta a ese momento. */
  onSeek?: (second: number) => void
}

function describe(second: number, entry: TimelineEntry | undefined): string {
  const t = formatClock(second)
  if (!entry) return `${t}: sin analizar`
  if (entry.kind === 'noface') return `${t}: sin rostro`
  if (entry.kind === 'error') return `${t}: error al analizar`
  const extra = entry.faces > 1 ? ` (${entry.faces} rostros)` : ''
  return `${t}: ${emotionLabel(entry.emotion)}, ${formatPercent(entry.confidence)}${extra}`
}

/** Una celda por segundo, coloreada con la emoción del rostro principal. */
export const EmotionTimeline = memo(function EmotionTimeline({
  start,
  length,
  entries,
  current,
  onSeek,
}: EmotionTimelineProps) {
  // Tope defensivo: una celda por segundo hasta 3 horas.
  const safeLength = Number.isFinite(length) ? Math.min(Math.max(1, Math.floor(length)), 10_800) : 1
  const seconds = Array.from({ length: safeLength }, (_, i) => start + i)
  const present = new Set<EmotionKey>()
  let noFace = false
  let errors = false
  for (const s of seconds) {
    const e = entries[s]
    if (e?.kind === 'face') present.add(e.emotion)
    else if (e?.kind === 'noface') noFace = true
    else if (e?.kind === 'error') errors = true
  }
  const dense = safeLength > 90

  return (
    <div className="grid gap-2">
      <div
        className={cn('flex h-7 items-stretch', dense ? 'gap-0' : 'gap-px')}
        role="group"
        aria-label="Línea de tiempo de emociones, un segmento por segundo"
      >
        {seconds.map((s) => {
          const entry = entries[s]
          const label = describe(s, entry)
          const style =
            entry?.kind === 'face'
              ? ({ backgroundColor: EMOTION_COLOR_VAR[entry.emotion] } as CSSProperties)
              : undefined
          const cell = cn(
            'min-w-0 flex-1 first:rounded-l-[4px] last:rounded-r-[4px] transition-[outline-color] outline-2 -outline-offset-2 outline-transparent',
            !entry && 'bg-muted',
            entry?.kind === 'noface' && 'bg-muted-foreground/35',
            entry?.kind === 'error' &&
              'bg-[repeating-linear-gradient(135deg,var(--color-muted-foreground)_0_2px,transparent_2px_5px)] opacity-60',
            current === s && 'outline-foreground',
          )
          return onSeek ? (
            <button
              key={s}
              type="button"
              title={label}
              aria-label={label}
              onClick={() => onSeek(s)}
              style={style}
              className={cn(cell, 'cursor-pointer hover:outline-foreground/50 focus-visible:outline-ring')}
            />
          ) : (
            <span key={s} title={label} style={style} className={cell} />
          )
        })}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>{formatClock(start)}</span>
        <span>{formatClock(start + safeLength)}</span>
      </div>
      {present.size || noFace || errors ? (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Leyenda">
          {[...present].map((e) => (
            <li key={e} className="inline-flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-[3px]"
                style={{ backgroundColor: EMOTION_COLOR_VAR[e] }}
                aria-hidden="true"
              />
              {emotionLabel(e)}
            </li>
          ))}
          {noFace ? (
            <li className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-[3px] bg-muted-foreground/35" aria-hidden="true" />
              Sin rostro
            </li>
          ) : null}
          {errors ? (
            <li className="inline-flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-[3px] bg-[repeating-linear-gradient(135deg,var(--color-muted-foreground)_0_2px,transparent_2px_4px)] opacity-60"
                aria-hidden="true"
              />
              Error
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  )
})
