import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Camera, X } from 'lucide-react'

import { CameraSelect } from '@/components/camera-select'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useCamera } from '@/hooks/use-camera'
import { captureFrame } from '@/lib/video'

interface CameraCaptureProps {
  onCapture: (file: File) => void
  onClose: () => void
}

function captureName(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `captura-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.jpg`
}

/** Vista previa de la cámara con "Tomar foto". La imagen solo se envía al analizarla. */
export function CameraCapture({ onCapture, onClose }: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const camera = useCamera(videoRef)
  const [capturing, setCapturing] = useState(false)
  const { start } = camera

  // Abre la cámara al mostrar la vista (una sola vez).
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void start()
  }, [start])

  const take = async () => {
    const video = videoRef.current
    if (!video) return
    setCapturing(true)
    const frame = await captureFrame(video)
    setCapturing(false)
    if (!frame) return
    camera.stop()
    onCapture(new File([frame.blob], captureName(), { type: 'image/jpeg' }))
  }

  return (
    <div className="grid gap-4">
      {camera.error ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>No se pudo usar la cámara</AlertTitle>
          <AlertDescription>{camera.error}</AlertDescription>
        </Alert>
      ) : null}
      <Card className="mx-auto w-full max-w-3xl gap-0 overflow-hidden py-0">
        <div className="flex items-center justify-center bg-muted/40 p-3 sm:p-4">
          <div className="relative w-fit">
            <video
              ref={videoRef}
              playsInline
              muted
              aria-label="Vista previa de la cámara"
              className="block aspect-auto h-auto max-h-[max(14rem,calc(100dvh-20rem))] w-auto max-w-full min-w-[min(100%,320px)] rounded-lg bg-black"
            />
            {camera.state !== 'on' ? (
              <div className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-white/80">
                {camera.state === 'starting' ? 'Abriendo la cámara…' : 'Cámara apagada'}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              onClick={() => void take()}
              disabled={camera.state !== 'on' || capturing}
            >
              <Camera aria-hidden="true" />
              Tomar foto
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                camera.stop()
                onClose()
              }}
            >
              <X aria-hidden="true" />
              Cancelar
            </Button>
            {camera.state === 'off' && camera.error ? (
              <Button type="button" variant="ghost" onClick={() => void start()}>
                Reintentar
              </Button>
            ) : null}
          </div>
          <CameraSelect
            devices={camera.devices}
            value={camera.deviceId}
            onChange={camera.selectDevice}
            disabled={camera.state === 'starting'}
          />
        </div>
      </Card>
    </div>
  )
}
