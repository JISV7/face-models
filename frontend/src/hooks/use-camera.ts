import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

export interface CameraDevice {
  deviceId: string
  label: string
}

export type CameraState = 'off' | 'starting' | 'on'

function cameraErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Permiso de cámara denegado. Permite el acceso a la cámara en el navegador y vuelve a intentarlo.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No se encontró ninguna cámara. Conecta una y vuelve a intentarlo.'
    case 'NotReadableError':
    case 'AbortError':
      return 'La cámara está en uso por otra aplicación. Ciérrala y vuelve a intentarlo.'
    default:
      return 'No se pudo abrir la cámara. Vuelve a intentarlo.'
  }
}

/**
 * Cámara del navegador con selector de dispositivo. La transmisión se asigna
 * al <video> que se pase en `videoRef` y se detiene al desmontar.
 */
export function useCamera(videoRef: RefObject<HTMLVideoElement | null>) {
  const [state, setState] = useState<CameraState>('off')
  const [error, setError] = useState<string | null>(null)
  const [devices, setDevices] = useState<CameraDevice[]>([])
  const [deviceId, setDeviceId] = useState<string>('')
  const streamRef = useRef<MediaStream | null>(null)

  const supported =
    typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)

  const refreshDevices = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      const cams = all
        .filter((d) => d.kind === 'videoinput')
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Cámara ${i + 1}` }))
      setDevices(cams)
      return cams
    } catch {
      return []
    }
  }, [])

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setState('off')
  }, [videoRef])

  const start = useCallback(
    async (wantedId?: string) => {
      if (!supported) {
        setError(
          window.isSecureContext
            ? 'Este navegador no permite usar la cámara.'
            : 'La cámara solo funciona en páginas https:// o en localhost.',
        )
        return false
      }
      streamRef.current?.getTracks().forEach((t) => t.stop())
      setError(null)
      setState('starting')
      const id = wantedId ?? deviceId
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: id ? { deviceId: { exact: id } } : { facingMode: 'user' },
          audio: false,
        })
        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play().catch(() => {})
        }
        // Las etiquetas de los dispositivos solo aparecen tras conceder permiso.
        await refreshDevices()
        const activeId = stream.getVideoTracks()[0]?.getSettings().deviceId
        if (activeId) setDeviceId(activeId)
        setState('on')
        return true
      } catch (err) {
        setError(cameraErrorMessage(err))
        setState('off')
        return false
      }
    },
    [deviceId, refreshDevices, supported, videoRef],
  )

  const selectDevice = useCallback(
    (id: string) => {
      setDeviceId(id)
      if (streamRef.current) void start(id)
    },
    [start],
  )

  // Detiene la cámara al desmontar.
  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), [])

  // Mantiene la lista al conectar o desconectar cámaras.
  useEffect(() => {
    if (!supported) return
    const md = navigator.mediaDevices
    const onChange = () => void refreshDevices()
    md.addEventListener('devicechange', onChange)
    return () => md.removeEventListener('devicechange', onChange)
  }, [refreshDevices, supported])

  return { state, error, devices, deviceId, supported, start, stop, selectDevice }
}
