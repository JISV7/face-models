import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { ApiError, UNREACHABLE_MESSAGE, checkHealth } from '@/lib/api'
import { loadBackendUrl, saveBackendUrl, validateBackendUrl } from '@/lib/backend-url'
import {
  BackendContext,
  type BackendContextValue,
  type ConnectionStatus,
  type TestResult,
} from '@/hooks/use-backend'

function connectionError(url: string, err: unknown): string {
  if (err instanceof ApiError && err.kind === 'request') return err.message
  if (err instanceof ApiError && err.message !== UNREACHABLE_MESSAGE) return err.message
  return `No se pudo conectar con ${url}. Comprueba que el notebook de Colab sigue en marcha y que es la URL del túnel actual.`
}

export function BackendProvider({ children }: { children: ReactNode }) {
  const [baseUrl, setBaseUrl] = useState<string | null>(loadBackendUrl)
  const [status, setStatus] = useState<ConnectionStatus>(() =>
    baseUrl ? 'checking' : 'disconnected',
  )
  const statusRef = useRef(status)
  useEffect(() => {
    statusRef.current = status
  }, [status])
  const [dialogOpen, setDialogOpen] = useState(() => baseUrl === null)
  const [dialogMessage, setDialogMessage] = useState<string | null>(null)

  // Comprueba la URL guardada al cargar la página (solo la inicial: las
  // siguientes ya se verifican en testAndSave).
  const [initialUrl] = useState(baseUrl)
  useEffect(() => {
    if (!initialUrl) return
    const controller = new AbortController()
    checkHealth(initialUrl, controller.signal).then(
      () => setStatus('connected'),
      (err: unknown) => {
        if (err instanceof ApiError && err.kind === 'aborted') return
        setStatus('disconnected')
        setDialogMessage(UNREACHABLE_MESSAGE)
        setDialogOpen(true)
      },
    )
    return () => controller.abort()
  }, [initialUrl])

  const openSettings = useCallback(() => {
    setDialogMessage(null)
    setDialogOpen(true)
  }, [])

  const closeSettings = useCallback(() => {
    // Sin URL guardada el diálogo es obligatorio.
    setDialogOpen((open) => (baseUrl ? false : open))
  }, [baseUrl])

  const reportUnreachable = useCallback(() => {
    setStatus('disconnected')
    setDialogMessage(UNREACHABLE_MESSAGE)
    setDialogOpen(true)
  }, [])

  const reportReachable = useCallback(() => setStatus('connected'), [])

  const testAndSave = useCallback(
    async (rawUrl: string): Promise<TestResult> => {
      const check = validateBackendUrl(rawUrl)
      if (!check.ok) return check

      const previous = statusRef.current
      setStatus('checking')
      try {
        await checkHealth(check.url)
      } catch (err) {
        // La URL guardada no cambia, así que la insignia vuelve a su estado anterior.
        setStatus(previous === 'checking' ? 'disconnected' : previous)
        return { ok: false, error: connectionError(check.url, err) }
      }

      saveBackendUrl(check.url)
      setBaseUrl(check.url)
      setStatus('connected')
      setDialogMessage(null)
      setDialogOpen(false)
      return { ok: true }
    },
    [],
  )

  const value = useMemo<BackendContextValue>(
    () => ({
      baseUrl,
      status,
      dialogOpen,
      dialogMessage,
      dialogDismissible: baseUrl !== null,
      openSettings,
      closeSettings,
      reportUnreachable,
      reportReachable,
      testAndSave,
    }),
    [
      baseUrl,
      status,
      dialogOpen,
      dialogMessage,
      openSettings,
      closeSettings,
      reportUnreachable,
      reportReachable,
      testAndSave,
    ],
  )

  return <BackendContext.Provider value={value}>{children}</BackendContext.Provider>
}
