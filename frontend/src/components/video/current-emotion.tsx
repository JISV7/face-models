import { Loader2, RotateCcw, Timer, WifiOff } from 'lucide-react'

import { EmotionResult } from '@/components/emotion-result'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { FrameResult } from '@/hooks/use-frame-analyzer'
import { emotionLabel, formatMs, mostCommonEmotion } from '@/lib/emotions'
import { formatClock } from '@/lib/video'

interface CurrentEmotionProps {
  result: FrameResult | null
  /** Se envió al menos un fotograma y se espera respuesta. */
  waiting: boolean
  lost: boolean
  onResume: () => void
  selected: number
  /** Texto cuando aún no hay resultados. */
  emptyHint: string
  /** Muestra el segundo del video al que corresponde el resultado. */
  showSecond?: boolean
}

/** Panel derecho: emoción actual del fotograma analizado. */
export function CurrentEmotion({
  result,
  waiting,
  lost,
  onResume,
  selected,
  emptyHint,
  showSecond = false,
}: CurrentEmotionProps) {
  if (lost) {
    return (
      <div className="grid gap-4">
        <Alert variant="destructive">
          <WifiOff aria-hidden="true" />
          <AlertTitle>Análisis en pausa</AlertTitle>
          <AlertDescription>
            Se perdió la conexión con el servidor. Guarda la nueva URL y pulsa “Reanudar”.
          </AlertDescription>
        </Alert>
        <Button onClick={onResume} className="justify-self-start">
          <RotateCcw aria-hidden="true" />
          Reanudar
        </Button>
      </div>
    )
  }

  if (!result) {
    return waiting ? (
      <div className="flex flex-col items-center gap-3 py-10 text-center">
        <Loader2 className="size-8 text-primary motion-safe:animate-spin" aria-hidden="true" />
        <p className="font-medium">Analizando el primer fotograma…</p>
        <p className="max-w-xs text-sm text-pretty text-muted-foreground">
          El primer análisis puede tardar más mientras el servidor descarga el modelo.
        </p>
      </div>
    ) : (
      <p className="py-10 text-center text-sm text-pretty text-muted-foreground">{emptyHint}</p>
    )
  }

  const { faces } = result
  const face = faces[Math.min(selected, faces.length - 1)]
  const common = mostCommonEmotion(faces)

  return (
    <div className="grid gap-4">
      {showSecond || faces.length > 1 ? (
        <p className="text-sm text-muted-foreground">
          {showSecond ? <>Segundo {formatClock(result.second)}</> : null}
          {showSecond && faces.length > 1 ? ' · ' : null}
          {faces.length > 1 ? (
            <>
              <span className="font-medium text-foreground">{faces.length} rostros detectados</span>
              {common ? <> · emoción más común: {emotionLabel(common)}</> : null}
            </>
          ) : null}
        </p>
      ) : null}

      {face ? (
        <EmotionResult face={face} faceNumber={faces.length > 1 ? selected + 1 : undefined} />
      ) : (
        <div className="py-6 text-center">
          <p className="font-medium">No se detecta ningún rostro en este momento</p>
          <p className="mt-1 text-sm text-pretty text-muted-foreground">
            Funciona mejor con la cara de frente y bien iluminada.
          </p>
        </div>
      )}

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Timer className="size-3.5" aria-hidden="true" />
        Tiempo de análisis: <span className="tabular-nums">{formatMs(result.latencyMs)}</span>
      </p>
    </div>
  )
}
