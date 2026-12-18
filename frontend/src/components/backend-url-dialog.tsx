import { useId, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, Loader2, PlugZap } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useBackend } from '@/hooks/use-backend'

export function BackendUrlDialog() {
  const { dialogOpen, dialogDismissible, closeSettings } = useBackend()

  return (
    <Dialog
      open={dialogOpen}
      onOpenChange={(open) => {
        if (!open) closeSettings()
      }}
    >
      <DialogContent
        showCloseButton={dialogDismissible}
        className="overscroll-contain sm:max-w-md"
        onEscapeKeyDown={(e) => {
          if (!dialogDismissible) e.preventDefault()
        }}
        onInteractOutside={(e) => {
          if (!dialogDismissible) e.preventDefault()
        }}
      >
        {/* Se vuelve a montar en cada apertura para partir del valor guardado. */}
        {dialogOpen ? <BackendUrlForm /> : null}
      </DialogContent>
    </Dialog>
  )
}

function BackendUrlForm() {
  const { baseUrl, dialogMessage, dialogDismissible, closeSettings, testAndSave } =
    useBackend()
  const [value, setValue] = useState(baseUrl ?? '')
  const [error, setError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const errorId = useId()
  const hintId = useId()

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setTesting(true)
    setError(null)
    const result = await testAndSave(value)
    setTesting(false)
    if (!result.ok) {
      setError(result.error)
      inputRef.current?.focus()
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="grid gap-4">
      <DialogHeader>
        <div className="mb-1 flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <PlugZap className="size-5" aria-hidden="true" />
        </div>
        <DialogTitle>Conectar con el servidor</DialogTitle>
        <DialogDescription className="text-pretty">
          Pega la URL pública del túnel que imprime el notebook de Colab. Se guarda en
          este navegador.
        </DialogDescription>
      </DialogHeader>

      {dialogMessage ? (
        <Alert variant="destructive">
          <AlertTriangle aria-hidden="true" />
          <AlertDescription>{dialogMessage}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-2">
        <Label htmlFor={inputId}>URL del servidor</Label>
        <Input
          ref={inputRef}
          id={inputId}
          name="backend-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          translate="no"
          placeholder="https://ejemplo.trycloudflare.com"
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            if (error) setError(null)
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${errorId} ${hintId}` : hintId}
          readOnly={testing}
          className="font-mono text-sm"
        />
        <p id={hintId} className="text-xs text-muted-foreground">
          Debe empezar por https://. Para pruebas locales se admite http://localhost o
          http://127.0.0.1.
        </p>
        <p
          id={errorId}
          aria-live="polite"
          className="text-sm break-words text-destructive empty:hidden"
        >
          {error}
        </p>
      </div>

      <DialogFooter>
        {dialogDismissible ? (
          <Button type="button" variant="outline" onClick={closeSettings} disabled={testing}>
            Cancelar
          </Button>
        ) : null}
        <Button type="submit" disabled={testing}>
          {testing ? (
            <>
              <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />
              Probando…
            </>
          ) : (
            'Probar y guardar'
          )}
        </Button>
      </DialogFooter>
    </form>
  )
}
