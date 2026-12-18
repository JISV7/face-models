import { memo } from 'react'

import type { FaceResult } from '@/lib/api'
import {
  EMOTION_COLOR_VAR,
  LOW_CONFIDENCE_THRESHOLD,
  emotionLabel,
  formatPercent,
} from '@/lib/emotions'
import { cn } from '@/lib/utils'

interface FaceListProps {
  faces: FaceResult[]
  thumbs: string[]
  selected: number
  onSelect: (index: number) => void
}

/** Lista compacta de rostros: número, miniatura, emoción y confianza. */
export const FaceList = memo(function FaceList({ faces, thumbs, selected, onSelect }: FaceListProps) {
  return (
    <ul className="grid max-h-[18.5rem] gap-1 overflow-y-auto overscroll-contain pr-1" aria-label="Rostros detectados">
      {faces.map((face, i) => {
        const isSelected = i === selected
        return (
          <li key={i}>
            <button
              type="button"
              onClick={() => onSelect(i)}
              aria-pressed={isSelected}
              className={cn(
                'flex w-full items-center gap-3 rounded-lg border px-2.5 py-1.5 text-left text-sm transition-[background-color,border-color] duration-150 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50',
                isSelected ? 'border-primary/50 bg-primary/5' : 'border-transparent',
              )}
            >
              <span className="w-5 shrink-0 text-center text-xs font-semibold text-muted-foreground tabular-nums">
                {i + 1}
              </span>
              {thumbs[i] ? (
                <img
                  src={thumbs[i]}
                  alt=""
                  width={36}
                  height={36}
                  className="size-9 shrink-0 rounded-md object-cover"
                />
              ) : (
                <span className="size-9 shrink-0 rounded-md bg-muted" aria-hidden="true" />
              )}
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: EMOTION_COLOR_VAR[face.dominant_emotion] }}
                  aria-hidden="true"
                />
                <span className="truncate font-medium">{emotionLabel(face.dominant_emotion)}</span>
                {face.confidence < LOW_CONFIDENCE_THRESHOLD ? (
                  <span className="shrink-0 text-xs text-amber-700 dark:text-amber-300">
                    Poco claro
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {formatPercent(face.confidence)}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
})
