import type { CSSProperties } from 'react'

import type { FaceResult } from '@/lib/api'
import { EMOTION_COLOR_VAR, EMOTION_ON_COLOR, emotionLabel, formatPercent } from '@/lib/emotions'
import { regionToPercent } from '@/lib/image'
import { cn } from '@/lib/utils'

interface FaceBoxesProps {
  faces: FaceResult[]
  /** Tamaño real del medio (imagen o video), para reescalar las regiones del backend. */
  mediaWidth: number
  mediaHeight: number
  selected?: number
  onSelect?: (index: number) => void
}

/**
 * Recuadros numerados sobre una imagen o un video. Se posicionan en
 * porcentajes, así que el contenedor debe tener exactamente el tamaño del medio.
 */
export function FaceBoxes({ faces, mediaWidth, mediaHeight, selected, onSelect }: FaceBoxesProps) {
  const numbered = faces.length > 1
  return (
    <>
      {faces.map((face, i) => {
        const p = regionToPercent(face.region, mediaWidth, mediaHeight)
        const isSelected = numbered && selected === i
        const label = `Rostro ${i + 1}: ${emotionLabel(face.dominant_emotion)}, ${formatPercent(face.confidence)}`
        const style = {
          left: `${p.left}%`,
          top: `${p.top}%`,
          width: `${p.width}%`,
          height: `${p.height}%`,
          '--box-color': EMOTION_COLOR_VAR[face.dominant_emotion],
          '--box-ink': EMOTION_ON_COLOR[face.dominant_emotion],
        } as CSSProperties

        const box = cn(
          'absolute animate-in rounded-md border-2 duration-300 fade-in-0 zoom-in-95 border-(--box-color) shadow-[0_0_0_1px_rgb(0_0_0/0.25)] transition-[box-shadow,opacity] duration-150',
          numbered && selected !== undefined && !isSelected && 'opacity-60',
          isSelected && 'shadow-[0_0_0_3px_var(--color-background)] opacity-100',
        )
        const tag = (
          <span className="absolute -top-px -left-px flex h-5 min-w-5 items-center justify-center rounded-br-md rounded-tl-[4px] bg-(--box-color) px-1 text-[11px] leading-none font-semibold text-(--box-ink) tabular-nums">
            {numbered ? i + 1 : emotionLabel(face.dominant_emotion)}
          </span>
        )

        return onSelect && numbered ? (
          <button
            key={i}
            type="button"
            style={style}
            className={cn(box, 'cursor-pointer outline-none hover:opacity-100 hover:shadow-[0_0_0_3px_var(--color-background)] focus-visible:ring-[3px] focus-visible:ring-ring')}
            onClick={() => onSelect(i)}
            aria-label={label}
            aria-pressed={isSelected}
          >
            {tag}
          </button>
        ) : (
          <div key={i} style={style} className={box} role="img" aria-label={label}>
            {tag}
          </div>
        )
      })}
    </>
  )
}
