import { useId, useRef } from 'react'
import { ImagePlus, RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useFileDrop } from '@/hooks/use-file-drop'
import { IMAGE_ACCEPT } from '@/lib/image'
import { cn } from '@/lib/utils'

interface ImageDropzoneProps {
  onFile: (file: File) => void
  /** Con una imagen ya cargada, la zona se reduce al botón "Cambiar imagen". */
  compact?: boolean
  disabled?: boolean
}

export function ImageDropzone({ onFile, compact = false, disabled = false }: ImageDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const hintId = useId()
  const { isDragging, dropProps } = useFileDrop(onFile, disabled)

  const input = (
    <input
      ref={inputRef}
      type="file"
      name="photo"
      accept={IMAGE_ACCEPT}
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(e) => {
        const file = e.target.files?.[0]
        // Permite volver a elegir el mismo archivo.
        e.target.value = ''
        if (file) onFile(file)
      }}
    />
  )

  if (compact) {
    return (
      <div {...dropProps}>
        {input}
        <Button
          type="button"
          variant="outline"
          onClick={() => inputRef.current?.click()}
          disabled={disabled}
          className={cn(isDragging && 'border-primary bg-primary/5 text-primary')}
        >
          <RefreshCw aria-hidden="true" />
          Cambiar imagen
        </Button>
      </div>
    )
  }

  return (
    <div {...dropProps}>
      {input}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        aria-describedby={hintId}
        className={cn(
          'group flex w-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-border bg-card/60 px-6 py-14 text-center transition-[border-color,background-color] duration-150 outline-none hover:border-primary/60 hover:bg-primary/[0.03] focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-60 sm:py-20',
          isDragging && 'border-primary bg-primary/5',
        )}
      >
        <span
          className={cn(
            'flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary transition-transform duration-150 group-hover:scale-105',
            isDragging && 'scale-110',
          )}
        >
          <ImagePlus className="size-7" aria-hidden="true" />
        </span>
        <span className="text-base font-medium text-foreground">
          {isDragging ? 'Suelta la imagen aquí' : 'Arrastra una foto o haz clic para elegirla'}
        </span>
        <span id={hintId} className="text-sm text-muted-foreground">
          JPG, PNG o WebP, hasta 8&nbsp;MB
        </span>
      </button>
    </div>
  )
}
