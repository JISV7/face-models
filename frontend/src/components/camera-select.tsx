import { useId } from 'react'

import type { CameraDevice } from '@/hooks/use-camera'
import { Label } from '@/components/ui/label'

interface CameraSelectProps {
  devices: CameraDevice[]
  value: string
  onChange: (deviceId: string) => void
  disabled?: boolean
}

/** Selector nativo de cámara (colores explícitos para el modo oscuro de Windows). */
export function CameraSelect({ devices, value, onChange, disabled }: CameraSelectProps) {
  const id = useId()
  if (devices.length === 0) return null
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Label htmlFor={id} className="shrink-0 text-sm text-muted-foreground">
        Cámara
      </Label>
      <select
        id={id}
        name="camera"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 min-w-0 max-w-64 truncate rounded-md border border-input bg-background px-2 text-sm text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
      >
        {devices.map((d) => (
          <option key={d.deviceId} value={d.deviceId} className="bg-background text-foreground">
            {d.label}
          </option>
        ))}
      </select>
    </div>
  )
}
