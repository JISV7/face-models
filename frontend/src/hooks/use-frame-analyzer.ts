import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

import { useBackend } from '@/hooks/use-backend'
import { ApiError, analyzeImage, type EmotionKey, type FaceResult } from '@/lib/api'
import { captureFrame } from '@/lib/video'

/** Estado de cada segundo en la línea de tiempo. */
export type TimelineEntry =
  | { kind: 'face'; emotion: EmotionKey; confidence: number; faces: number }
  | { kind: 'noface' }
  | { kind: 'error' }

export interface FrameResult {
  second: number
  faces: FaceResult[]
  /** Tamaño del fotograma enviado: las regiones se reescalan respecto a él. */
  width: number
  height: number
  latencyMs: number
}

interface Options {
  videoRef: RefObject<HTMLVideoElement | null>
  /** Mientras es true se envía 1 fotograma por segundo. */
  active: boolean
  /** 'media': segundo del video (archivo). 'wall': segundos transcurridos (cámara). */
  clock: 'media' | 'wall'
  /** Se llama una sola vez cuando el servidor deja de responder; el análisis queda en pausa. */
  onConnectionLost: () => void
}

const TICK_MS = 200

function largestFace(faces: FaceResult[]): FaceResult {
  return faces.reduce((a, b) => (b.region.w * b.region.h > a.region.w * a.region.h ? b : a))
}

export function useFrameAnalyzer({ videoRef, active, clock, onConnectionLost }: Options) {
  const { baseUrl, reportUnreachable, reportReachable } = useBackend()
  const [timeline, setTimeline] = useState<Record<number, TimelineEntry>>({})
  const [latest, setLatest] = useState<FrameResult | null>(null)
  const [lost, setLost] = useState(false)
  const [busy, setBusy] = useState(false)

  const results = useRef(new Map<number, FrameResult>())
  const attempted = useRef(new Set<number>())
  const inFlight = useRef<AbortController | null>(null)
  const lostRef = useRef(false)
  const wallStart = useRef(0)
  const wallElapsed = useRef(0)
  const latestRefs = useRef({ baseUrl, reportUnreachable, reportReachable, onConnectionLost })
  useEffect(() => {
    latestRefs.current = { baseUrl, reportUnreachable, reportReachable, onConnectionLost }
  })

  const currentSecond = useCallback((): number | null => {
    const video = videoRef.current
    if (!video) return null
    if (clock === 'media') return Math.floor(video.currentTime)
    return Math.floor((wallElapsed.current + performance.now() - wallStart.current) / 1000)
  }, [clock, videoRef])

  const sendFrame = useCallback(
    async (second: number) => {
      const video = videoRef.current
      const { baseUrl: url } = latestRefs.current
      if (!video || !url) return
      attempted.current.add(second)
      const frame = await captureFrame(video)
      if (!frame) {
        attempted.current.delete(second)
        return
      }
      const controller = new AbortController()
      inFlight.current = controller
      setBusy(true)
      try {
        const res = await analyzeImage(url, frame.blob, `frame-${second}.jpg`, controller.signal)
        latestRefs.current.reportReachable()
        const result: FrameResult = {
          second,
          faces: res.faces,
          width: frame.width,
          height: frame.height,
          latencyMs: res.latency_ms,
        }
        results.current.set(second, result)
        setLatest(result)
        const main = res.faces.length ? largestFace(res.faces) : null
        setTimeline((t) => ({
          ...t,
          [second]: main
            ? {
                kind: 'face',
                emotion: main.dominant_emotion,
                confidence: main.confidence,
                faces: res.faces.length,
              }
            : { kind: 'noface' },
        }))
      } catch (err) {
        if (err instanceof ApiError && err.kind === 'aborted') {
          attempted.current.delete(second)
        } else if (err instanceof ApiError && err.kind === 'unreachable') {
          // Este segundo se reintentará al reanudar.
          attempted.current.delete(second)
          if (!lostRef.current) {
            lostRef.current = true
            setLost(true)
            latestRefs.current.onConnectionLost()
            latestRefs.current.reportUnreachable()
          }
        } else {
          setTimeline((t) => ({ ...t, [second]: { kind: 'error' } }))
        }
      } finally {
        if (inFlight.current === controller) inFlight.current = null
        setBusy(false)
      }
    },
    [videoRef],
  )

  // Bucle: cada 200 ms comprueba si toca un segundo nuevo y no hay petición en curso.
  useEffect(() => {
    if (!active || lost) return
    if (clock === 'wall') wallStart.current = performance.now()
    const id = window.setInterval(() => {
      const video = videoRef.current
      if (!video || video.readyState < 2 || inFlight.current) return
      const second = currentSecond()
      if (second === null || attempted.current.has(second)) return
      void sendFrame(second)
    }, TICK_MS)
    return () => {
      window.clearInterval(id)
      if (clock === 'wall') wallElapsed.current += performance.now() - wallStart.current
    }
  }, [active, clock, currentSecond, lost, sendFrame, videoRef])

  /** Quita la pausa por conexión perdida (tras reconectar). */
  const resume = useCallback(() => {
    lostRef.current = false
    setLost(false)
  }, [])

  /** Borra todo para un nuevo video o una nueva sesión de cámara. */
  const reset = useCallback(() => {
    inFlight.current?.abort()
    inFlight.current = null
    results.current.clear()
    attempted.current.clear()
    wallElapsed.current = 0
    lostRef.current = false
    setLost(false)
    setTimeline({})
    setLatest(null)
  }, [])

  /** Resultado de un segundo, o del último analizado en los 2 segundos anteriores. */
  const resultNear = useCallback((second: number): FrameResult | null => {
    for (let s = second; s >= second - 2; s--) {
      const r = results.current.get(s)
      if (r) return r
    }
    return null
  }, [])

  // Cancela la petición en curso al desmontar.
  useEffect(() => () => inFlight.current?.abort(), [])

  return { timeline, latest, lost, busy, resume, reset, resultNear, currentSecond }
}
