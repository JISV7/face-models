import { createContext, useContext } from 'react'

export type ConnectionStatus = 'checking' | 'connected' | 'disconnected'

export type TestResult = { ok: true } | { ok: false; error: string }

export interface BackendContextValue {
  /** URL guardada y normalizada, o null si aún no hay ninguna. */
  baseUrl: string | null
  status: ConnectionStatus
  dialogOpen: boolean
  /** Mensaje que explica por qué se abrió el diálogo (p. ej. servidor inaccesible). */
  dialogMessage: string | null
  /** El diálogo no se puede cerrar hasta que haya una URL guardada. */
  dialogDismissible: boolean
  openSettings: () => void
  closeSettings: () => void
  /** Marca el servidor como caído y abre el diálogo con la URL guardada. */
  reportUnreachable: () => void
  /** Una petición correcta confirma que el servidor responde. */
  reportReachable: () => void
  testAndSave: (rawUrl: string) => Promise<TestResult>
}

export const BackendContext = createContext<BackendContextValue | null>(null)

export function useBackend(): BackendContextValue {
  const ctx = useContext(BackendContext)
  if (!ctx) throw new Error('useBackend debe usarse dentro de <BackendProvider>')
  return ctx
}
