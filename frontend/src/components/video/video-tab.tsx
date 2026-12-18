import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AlertCircle,
  Camera,
  CameraOff,
  FileVideo,
  Pause,
  Play,
  Square,
  Upload,
  X,
} from 'lucide-react'

import { CameraSelect } from '@/components/camera-select'
import { FaceBoxes } from '@/components/face-boxes'
import { FileDropzone } from '@/components/file-dropzone'
import { CurrentEmotion } from '@/components/video/current-emotion'
import { EmotionTimeline } from '@/components/video/emotion-timeline'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useBackend } from '@/hooks/use-backend'
import { useCamera } from '@/hooks/use-camera'
import { useFrameAnalyzer, type FrameResult } from '@/hooks/use-frame-analyzer'
import {
  UNPLAYABLE_VIDEO_MESSAGE,
  VIDEO_ACCEPT,
  formatClock,
  validateVideoFile,
} from '@/lib/video'
import { cn } from '@/lib/utils'

type Source = 'file' | 'camera'

export function VideoTab() {
  const [source, setSource] = useState<Source>('file')

  // Evita que el navegador abra el archivo si se suelta fuera de la zona.
  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault()
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', prevent)
    }
  }, [])

  return (
    <div className="grid gap-4">
      <div
        role="radiogroup"
        aria-label="Origen del video"
        className="inline-flex w-fit gap-1 rounded-lg border bg-card p-1 shadow-xs"
      >
        {(
          [
            ['file', 'Archivo', <Upload key="i" aria-hidden="true" />],
            ['camera', 'Cámara en vivo', <Camera key="i" aria-hidden="true" />],
          ] as const
        ).map(([value, label, icon]) => (
          <Button
            key={value}
            type="button"
            role="radio"
            aria-checked={source === value}
            variant={source === value ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setSource(value)}
          >
            {icon}
            {label}
          </Button>
        ))}
      </div>
      {source === 'file' ? <FileSource /> : <CameraSource />}
    </div>
  )
}

/** Hook común: pausa por conexión perdida y reanudación tras reconectar. */
function useResume(onResumed: () => void) {
  const { status, openSettings } = useBackend()
  return useCallback(
    (resume: () => void) => {
      if (status !== 'connected') {
        openSettings()
        return
      }
      resume()
      onResumed()
    },
    [onResumed, openSettings, status],
  )
}

interface StageProps {
  children: ReactNode
  result: FrameResult | null
  selected: number
  onSelect: (i: number) => void
  footer: ReactNode
  dimmed?: boolean
}

/** Video con los recuadros encima y una barra inferior. */
function Stage({ children, result, selected, onSelect, footer, dimmed }: StageProps) {
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="flex items-center justify-center bg-muted/40 p-3 sm:p-4">
        <div className={cn('relative w-fit transition-opacity', dimmed && 'opacity-70')}>
          {children}
          {result ? (
            <FaceBoxes
              faces={result.faces}
              mediaWidth={result.width}
              mediaHeight={result.height}
              selected={selected}
              onSelect={onSelect}
            />
          ) : null}
        </div>
      </div>
      <div className="grid gap-3 border-t px-4 py-3">{footer}</div>
    </Card>
  )
}

const VIDEO_CLASS =
  'block h-auto max-h-[max(14rem,min(520px,calc(100dvh-24rem)))] w-auto max-w-full rounded-lg bg-black'

function ResultsCard({ children }: { children: ReactNode }) {
  return (
    <Card className="py-5">
      <CardContent className="px-5" aria-live="polite">
        <h2 className="sr-only">Emoción actual</h2>
        {children}
      </CardContent>
    </Card>
  )
}

function DismissibleError({ message, onClose, title }: { message: string; onClose: () => void; title: string }) {
  return (
    <Alert variant="destructive" className="relative animate-in pr-10 duration-200 fade-in-0">
      <AlertCircle aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={onClose}
        aria-label="Cerrar aviso"
        className="absolute top-1.5 right-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
      >
        <X aria-hidden="true" />
      </Button>
    </Alert>
  )
}

/* ---------------------------------------------------------------- Archivo */

function FileSource() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [video, setVideo] = useState<{ url: string; name: string } | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  const [selected, setSelected] = useState(0)
  /** Algunos WebM (p. ej. de MediaRecorder) no declaran duración hasta llegar al final. */
  const probingDuration = useRef(false)

  const pause = useCallback(() => videoRef.current?.pause(), [])
  const analyzer = useFrameAnalyzer({
    videoRef,
    active: playing,
    clock: 'media',
    onConnectionLost: pause,
  })
  const { reset } = analyzer

  // Libera la URL del video anterior y al desmontar.
  useEffect(() => () => (video ? URL.revokeObjectURL(video.url) : undefined), [video])

  const handleFile = useCallback(
    (file: File) => {
      const error = validateVideoFile(file)
      if (error) {
        setFileError(error)
        return
      }
      setFileError(null)
      reset()
      setSelected(0)
      setTime(0)
      setDuration(0)
      setPlaying(false)
      // El video nunca sale del navegador: solo se envían fotogramas.
      setVideo({ url: URL.createObjectURL(file), name: file.name })
    },
    [reset],
  )

  const play = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    if (v.ended) v.currentTime = 0
    void v.play().catch(() => {})
  }, [])

  const stop = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    v.pause()
    v.currentTime = 0
  }, [])

  const seek = useCallback((second: number) => {
    const v = videoRef.current
    if (v) v.currentTime = Math.min(second + 0.05, v.duration || second)
  }, [])

  const tryResume = useResume(play)
  const second = Math.floor(time)
  const shown = analyzer.resultNear(second)
  const totalSeconds = Number.isFinite(duration) ? Math.max(1, Math.ceil(duration)) : second + 1
  const analyzed = Object.keys(analyzer.timeline).length

  const errorAlert = fileError ? (
    <DismissibleError
      title="No se pudo usar el archivo"
      message={fileError}
      onClose={() => setFileError(null)}
    />
  ) : null

  const dropzoneProps = {
    onFile: handleFile,
    name: 'video',
    accept: VIDEO_ACCEPT,
    icon: <FileVideo aria-hidden="true" />,
    title: 'Arrastra un video o haz clic para elegirlo',
    dropTitle: 'Suelta el video aquí',
    hint: (
      <>
        MP4, WebM o MOV, hasta 200&nbsp;MB. El video no se sube: se analiza 1 fotograma por
        segundo.
      </>
    ),
    changeLabel: 'Cambiar video',
  }

  if (!video) {
    return (
      <div className="grid gap-4">
        {errorAlert}
        <FileDropzone {...dropzoneProps} />
      </div>
    )
  }

  return (
    <div className="grid gap-4">
      {errorAlert}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-start">
        <Stage
          result={shown}
          selected={selected}
          onSelect={setSelected}
          dimmed={analyzer.lost}
          footer={
            <>
              <EmotionTimeline
                start={0}
                length={totalSeconds}
                entries={analyzer.timeline}
                current={second}
                onSeek={seek}
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {playing ? (
                    <Button type="button" variant="outline" size="sm" onClick={pause}>
                      <Pause aria-hidden="true" />
                      Pausar
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => (analyzer.lost ? tryResume(analyzer.resume) : play())}
                    >
                      <Play aria-hidden="true" />
                      {analyzer.lost ? 'Reanudar' : 'Reproducir'}
                    </Button>
                  )}
                  <Button type="button" variant="outline" size="sm" onClick={stop}>
                    <Square aria-hidden="true" />
                    Detener
                  </Button>
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {formatClock(time)} / {formatClock(duration)}
                  </span>
                </div>
                <FileDropzone {...dropzoneProps} compact />
              </div>
              <p className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span className="min-w-0 truncate" title={video.name}>
                  {video.name}
                </span>
                <span className="tabular-nums">
                  {analyzed} de {totalSeconds} segundos analizados
                </span>
              </p>
            </>
          }
        >
          <video
            key={video.url}
            ref={videoRef}
            src={video.url}
            playsInline
            preload="auto"
            aria-label={`Video: ${video.name}`}
            className={VIDEO_CLASS}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget
              if (Number.isFinite(v.duration)) {
                setDuration(v.duration)
                play()
              } else {
                probingDuration.current = true
                v.currentTime = 1e101
              }
            }}
            onDurationChange={(e) => {
              const v = e.currentTarget
              if (!probingDuration.current || !Number.isFinite(v.duration)) return
              probingDuration.current = false
              setDuration(v.duration)
              v.currentTime = 0
              play()
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onTimeUpdate={(e) => !probingDuration.current && setTime(e.currentTarget.currentTime)}
            onSeeked={(e) => !probingDuration.current && setTime(e.currentTarget.currentTime)}
            onError={() => {
              setFileError(UNPLAYABLE_VIDEO_MESSAGE)
              setVideo(null)
            }}
          />
        </Stage>

        <ResultsCard>
          <CurrentEmotion
            result={shown}
            waiting={analyzer.busy && analyzed === 0}
            lost={analyzer.lost}
            onResume={() => tryResume(analyzer.resume)}
            selected={selected}
            emptyHint={
              playing
                ? 'Analizando…'
                : 'Pulsa “Reproducir”: se analiza 1 fotograma por segundo mientras el video avanza.'
            }
            showSecond
          />
        </ResultsCard>
      </div>
    </div>
  )
}

/* ----------------------------------------------------------------- Cámara */

const CAMERA_WINDOW = 60

function CameraSource() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const camera = useCamera(videoRef)
  const [selected, setSelected] = useState(0)
  const [elapsed, setElapsed] = useState(0)

  const live = camera.state === 'on'
  const analyzer = useFrameAnalyzer({
    videoRef,
    active: live,
    clock: 'wall',
    // La cámara sigue mostrando imagen; solo se detiene el envío de fotogramas.
    onConnectionLost: () => {},
  })
  const { reset, currentSecond } = analyzer

  // Reloj visible de la sesión de cámara.
  useEffect(() => {
    if (!live) return
    const id = window.setInterval(() => setElapsed(currentSecond() ?? 0), 500)
    return () => window.clearInterval(id)
  }, [currentSecond, live])

  const start = useCallback(async () => {
    reset()
    setElapsed(0)
    setSelected(0)
    await camera.start()
  }, [camera, reset])

  const tryResume = useResume(useCallback(() => {}, []))
  const result = analyzer.latest
  const windowStart = Math.max(0, elapsed + 1 - CAMERA_WINDOW)

  return (
    <div className="grid gap-4">
      {camera.error ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>No se pudo usar la cámara</AlertTitle>
          <AlertDescription>{camera.error}</AlertDescription>
        </Alert>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-start">
        <Stage
          result={live ? result : null}
          selected={selected}
          onSelect={setSelected}
          dimmed={analyzer.lost}
          footer={
            <>
              {live ? (
                <EmotionTimeline
                  start={windowStart}
                  length={Math.min(CAMERA_WINDOW, elapsed + 1)}
                  entries={analyzer.timeline}
                  current={elapsed}
                />
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {live ? (
                    <Button type="button" variant="outline" size="sm" onClick={camera.stop}>
                      <CameraOff aria-hidden="true" />
                      Detener
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void start()}
                      disabled={camera.state === 'starting'}
                    >
                      <Camera aria-hidden="true" />
                      {camera.state === 'starting' ? 'Abriendo cámara…' : 'Iniciar cámara'}
                    </Button>
                  )}
                  {live ? (
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {formatClock(elapsed)}
                    </span>
                  ) : null}
                </div>
                <CameraSelect
                  devices={camera.devices}
                  value={camera.deviceId}
                  onChange={camera.selectDevice}
                  disabled={camera.state === 'starting'}
                />
              </div>
            </>
          }
        >
          <video
            ref={videoRef}
            playsInline
            muted
            aria-label="Imagen de la cámara"
            className={cn(VIDEO_CLASS, !live && 'aspect-video w-[min(100%,640px)]')}
          />
          {!live ? (
            <div className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-white/80">
              {camera.state === 'starting'
                ? 'Abriendo la cámara…'
                : 'La imagen no se guarda ni se sube: solo se envía 1 fotograma por segundo.'}
            </div>
          ) : null}
        </Stage>

        <ResultsCard>
          <CurrentEmotion
            result={live ? result : null}
            waiting={live && analyzer.busy && !result}
            lost={analyzer.lost}
            onResume={() => tryResume(analyzer.resume)}
            selected={selected}
            emptyHint="Pulsa “Iniciar cámara” para analizar tu expresión en vivo."
          />
        </ResultsCard>
      </div>
    </div>
  )
}
