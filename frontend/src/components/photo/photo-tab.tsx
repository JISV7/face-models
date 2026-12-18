import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { AlertCircle, Camera, CircleStop, Loader2, RotateCcw, ScanFace, Timer, X } from 'lucide-react'

import { EmotionResult } from '@/components/emotion-result'
import { FaceBoxes } from '@/components/face-boxes'
import { CameraCapture } from '@/components/photo/camera-capture'
import { ImageDropzone } from '@/components/photo/image-dropzone'
import { FaceList } from '@/components/photo/face-list'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useBackend } from '@/hooks/use-backend'
import { useFileDrop } from '@/hooks/use-file-drop'
import { ApiError, analyzeImage, type AnalyzeResponse } from '@/lib/api'
import { emotionLabel, formatMs, mostCommonEmotion } from '@/lib/emotions'
import {
  cropFaces,
  imageTypeOf,
  loadImage,
  releaseImage,
  validateImageFile,
  type LoadedImage,
} from '@/lib/image'
import { cn } from '@/lib/utils'

type Phase =
  | { kind: 'idle' }
  | { kind: 'analyzing' }
  | { kind: 'done'; result: AnalyzeResponse; thumbs: string[] }
  | { kind: 'error'; message: string; retryable: boolean }
  | { kind: 'cancelled' }

export function PhotoTab() {
  const { baseUrl, status, reportUnreachable, reportReachable, openSettings } = useBackend()
  const [image, setImage] = useState<LoadedImage | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [fileError, setFileError] = useState<string | null>(null)
  const [selected, setSelected] = useState(0)
  const [cameraOpen, setCameraOpen] = useState(false)
  /** Cambia en cada análisis para volver a animar la entrada de los resultados. */
  const [runId, setRunId] = useState(0)
  const controllerRef = useRef<AbortController | null>(null)
  /** Se reintentará el análisis en cuanto el servidor vuelva a estar conectado. */
  const retryOnReconnect = useRef(false)
  const detailRef = useRef<HTMLDivElement>(null)

  // Libera la imagen anterior cuando cambia y al desmontar.
  useEffect(() => () => releaseImage(image), [image])
  useEffect(() => () => controllerRef.current?.abort(), [])

  const analyze = useCallback(
    async (target: File, loaded: LoadedImage) => {
      controllerRef.current?.abort()
      retryOnReconnect.current = false
      if (!baseUrl) {
        openSettings()
        retryOnReconnect.current = true
        setPhase({ kind: 'error', message: 'Conecta el servidor para analizar la foto.', retryable: true })
        return
      }

      const controller = new AbortController()
      controllerRef.current = controller
      setPhase({ kind: 'analyzing' })
      setRunId((id) => id + 1)
      setSelected(0)

      try {
        const result = await analyzeImage(baseUrl, target, target.name, controller.signal)
        reportReachable()
        const thumbs =
          result.faces.length > 1
            ? await cropFaces(
                loaded.bitmap,
                result.faces.map((f) => f.region),
              )
            : []
        if (controller.signal.aborted) return
        setPhase({ kind: 'done', result, thumbs })
      } catch (err) {
        if (err instanceof ApiError && err.kind === 'aborted') return
        if (err instanceof ApiError && err.kind === 'unreachable') {
          retryOnReconnect.current = true
          reportUnreachable()
          setPhase({ kind: 'error', message: err.message, retryable: true })
          return
        }
        const message =
          err instanceof ApiError
            ? err.message
            : 'No se pudo completar el análisis. Inténtalo de nuevo.'
        setPhase({ kind: 'error', message, retryable: true })
      }
    },
    [baseUrl, openSettings, reportUnreachable, reportReachable],
  )

  // Tras reconectar desde el diálogo, reanuda el análisis pendiente.
  const resumeAfterReconnect = useEffectEvent(() => {
    if (!retryOnReconnect.current || !file || !image) return
    void analyze(file, image)
  })
  useEffect(() => {
    if (status === 'connected') resumeAfterReconnect()
  }, [status])

  const handleFile = useCallback(
    async (picked: File) => {
      const error = validateImageFile(picked)
      if (error) {
        setFileError(error)
        return
      }

      let loaded: LoadedImage
      try {
        loaded = await loadImage(picked)
      } catch (err) {
        setFileError(err instanceof Error ? err.message : String(err))
        return
      }

      // Algunos sistemas no informan el tipo MIME; el backend lo necesita.
      const type = imageTypeOf(picked) ?? picked.type
      const normalized =
        picked.type === type ? picked : new File([picked], picked.name, { type })

      setFileError(null)
      setFile(normalized)
      setImage(loaded)
      void analyze(normalized, loaded)
    },
    [analyze],
  )

  const handleSelect = useCallback((index: number) => {
    setSelected(index)
    // En móvil el detalle queda debajo: lo acercamos a la vista.
    if (window.matchMedia('(max-width: 1023px)').matches) {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      detailRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' })
    }
  }, [])

  const cancelAnalysis = useCallback(() => {
    controllerRef.current?.abort()
    retryOnReconnect.current = false
    setPhase({ kind: 'cancelled' })
  }, [])

  const analyzing = phase.kind === 'analyzing'
  const panelDrop = useFileDrop(handleFile)

  // Evita que el navegador abra la imagen si se suelta fuera de la zona.
  useEffect(() => {
    const prevent = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', prevent)
    }
  }, [])

  const fileAlert = fileError ? (
    <Alert variant="destructive" className="relative animate-in pr-10 duration-200 fade-in-0">
      <AlertCircle aria-hidden="true" />
      <AlertTitle>No se pudo usar el archivo</AlertTitle>
      <AlertDescription>{fileError}</AlertDescription>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={() => setFileError(null)}
        aria-label="Cerrar aviso"
        className="absolute top-1.5 right-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
      >
        <X aria-hidden="true" />
      </Button>
    </Alert>
  ) : null

  const cameraButton = (
    <Button type="button" variant="outline" onClick={() => setCameraOpen(true)}>
      <Camera aria-hidden="true" />
      Usar la cámara
    </Button>
  )

  if (cameraOpen) {
    return (
      <div className="grid gap-4">
        {fileAlert}
        <CameraCapture
          onCapture={(captured) => {
            setCameraOpen(false)
            void handleFile(captured)
          }}
          onClose={() => setCameraOpen(false)}
        />
      </div>
    )
  }

  if (!image) {
    return (
      <div className="grid gap-4">
        {fileAlert}
        <ImageDropzone onFile={handleFile} />
        <div className="flex items-center justify-center gap-3 text-sm text-muted-foreground">
          <span>o bien</span>
          {cameraButton}
        </div>
      </div>
    )
  }

  const faces = phase.kind === 'done' ? phase.result.faces : []

  return (
    <div className="grid gap-4">
      {fileAlert}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-start">
        <Card
          {...panelDrop.dropProps}
          className={cn(
            'gap-0 overflow-hidden py-0 transition-shadow',
            panelDrop.isDragging && 'ring-2 ring-primary',
          )}
        >
          <div className="flex items-center justify-center bg-muted/40 p-3 sm:p-4">
            <div className="relative w-fit">
              <img
                src={image.url}
                width={image.width}
                height={image.height}
                alt="Foto analizada"
                className={cn(
                  // Alto disponible: ventana menos encabezado, pestañas, márgenes y pie de la tarjeta.
                  'block h-auto max-h-[max(16rem,min(640px,calc(100dvh-17.5rem)))] w-auto max-w-full rounded-lg transition-opacity short:max-h-[max(16rem,calc(100dvh-15rem))]',
                  analyzing && 'opacity-70',
                )}
              />
              {phase.kind === 'done' ? (
                <FaceBoxes
                  faces={faces}
                  mediaWidth={image.width}
                  mediaHeight={image.height}
                  selected={selected}
                  onSelect={handleSelect}
                />
              ) : null}
              {analyzing ? (
                <div className="absolute inset-0 grid place-items-center">
                  <span className="inline-flex items-center gap-2 rounded-full bg-background/90 px-3 py-1.5 text-sm font-medium shadow-sm">
                    <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
                    Analizando…
                  </span>
                </div>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
            <p className="min-w-0 truncate text-sm text-muted-foreground" title={file?.name}>
              {file?.name}
            </p>
            <div className="flex flex-wrap gap-2">
              {cameraButton}
              <ImageDropzone onFile={handleFile} compact />
            </div>
          </div>
        </Card>

        <Card className="py-5 lg:max-h-[calc(100dvh-11rem)] lg:overflow-y-auto lg:overscroll-contain short:lg:max-h-[calc(100dvh-9.5rem)]">
          <CardContent className="px-5" aria-live="polite" aria-busy={analyzing}>
            <h2 className="sr-only">Resultados del análisis</h2>
            <div
              key={`${phase.kind}-${runId}`}
              className="animate-in duration-300 ease-out fade-in-0 slide-in-from-bottom-1"
            >
              <ResultsPanel
                phase={phase}
                selected={selected}
                onSelect={handleSelect}
                detailRef={detailRef}
                onRetry={() => file && image && void analyze(file, image)}
                onCancel={cancelAnalysis}
              />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

interface ResultsPanelProps {
  phase: Phase
  selected: number
  onSelect: (index: number) => void
  detailRef: RefObject<HTMLDivElement | null>
  onRetry: () => void
  onCancel: () => void
}

function ResultsPanel({
  phase,
  selected,
  onSelect,
  detailRef,
  onRetry,
  onCancel,
}: ResultsPanelProps) {
  if (phase.kind === 'idle') return null

  if (phase.kind === 'analyzing') {
    return (
      <div className="flex flex-col items-center gap-3 py-10 text-center">
        <Loader2 className="size-8 text-primary motion-safe:animate-spin" aria-hidden="true" />
        <p className="font-medium">Analizando la foto…</p>
        <p className="max-w-xs text-sm text-pretty text-muted-foreground">
          El primer análisis puede tardar más mientras el servidor descarga el modelo.
        </p>
        <Button variant="outline" size="sm" onClick={onCancel} className="mt-1">
          <CircleStop aria-hidden="true" />
          Cancelar análisis
        </Button>
      </div>
    )
  }

  if (phase.kind === 'cancelled') {
    return (
      <div className="flex flex-col items-center gap-3 py-10 text-center">
        <p className="font-medium">Análisis cancelado</p>
        <p className="max-w-xs text-sm text-pretty text-muted-foreground">
          Vuelve a analizar esta foto o elige otra.
        </p>
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-1">
          <RotateCcw aria-hidden="true" />
          Analizar de nuevo
        </Button>
      </div>
    )
  }

  if (phase.kind === 'error') {
    return (
      <div className="grid gap-4">
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>No se pudo analizar la foto</AlertTitle>
          <AlertDescription>{phase.message}</AlertDescription>
        </Alert>
        {phase.retryable ? (
          <Button variant="outline" onClick={onRetry} className="justify-self-start">
            <RotateCcw aria-hidden="true" />
            Reintentar
          </Button>
        ) : null}
      </div>
    )
  }

  const { result, thumbs } = phase
  const latency = (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Timer className="size-3.5" aria-hidden="true" />
      Tiempo de análisis: <span className="tabular-nums">{formatMs(result.latency_ms)}</span>
    </p>
  )

  if (result.faces.length === 0) {
    return (
      <div className="grid gap-4">
        <div className="flex flex-col items-center gap-3 py-8 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
            <ScanFace className="size-6" aria-hidden="true" />
          </span>
          <p className="font-medium">No se detectó ningún rostro</p>
          <p className="max-w-xs text-sm text-pretty text-muted-foreground">
            Prueba con una foto de frente, bien iluminada y con la cara visible.
          </p>
        </div>
        {latency}
      </div>
    )
  }

  if (result.faces.length === 1) {
    return (
      <div className="grid gap-5">
        <EmotionResult face={result.faces[0]} />
        {latency}
      </div>
    )
  }

  const common = mostCommonEmotion(result.faces)
  const current = result.faces[Math.min(selected, result.faces.length - 1)]

  return (
    <div className="grid gap-5">
      <p className="text-sm font-medium">
        {result.faces.length} rostros detectados
        {common ? (
          <span className="text-muted-foreground"> · emoción más común: {emotionLabel(common)}</span>
        ) : null}
      </p>
      <FaceList faces={result.faces} thumbs={thumbs} selected={selected} onSelect={onSelect} />
      <div ref={detailRef} className="scroll-mt-4 border-t pt-5">
        <EmotionResult face={current} faceNumber={selected + 1} />
      </div>
      {latency}
    </div>
  )
}
