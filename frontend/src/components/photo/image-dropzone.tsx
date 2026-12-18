import { ImagePlus } from 'lucide-react'

import { FileDropzone } from '@/components/file-dropzone'
import { IMAGE_ACCEPT } from '@/lib/image'

interface ImageDropzoneProps {
  onFile: (file: File) => void
  /** Con una imagen ya cargada, la zona se reduce al botón "Cambiar imagen". */
  compact?: boolean
  disabled?: boolean
}

export function ImageDropzone(props: ImageDropzoneProps) {
  return (
    <FileDropzone
      {...props}
      name="photo"
      accept={IMAGE_ACCEPT}
      icon={<ImagePlus aria-hidden="true" />}
      title="Arrastra una foto o haz clic para elegirla"
      dropTitle="Suelta la imagen aquí"
      hint={<>JPG, PNG o WebP, hasta 8&nbsp;MB</>}
      changeLabel="Cambiar imagen"
    />
  )
}
