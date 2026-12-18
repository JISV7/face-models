import { Loader2 } from 'lucide-react'

import { cn } from '@/lib/utils'
import { useBackend, type ConnectionStatus } from '@/hooks/use-backend'

const LABELS: Record<ConnectionStatus, string> = {
  connected: 'Conectado',
  disconnected: 'Desconectado',
  checking: 'Verificando…',
}

const STYLES: Record<ConnectionStatus, string> = {
  connected:
    'border-emerald-600/25 bg-emerald-50 text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-500/10 dark:text-emerald-300',
  disconnected:
    'border-red-600/25 bg-red-50 text-red-800 dark:border-red-400/25 dark:bg-red-500/10 dark:text-red-300',
  checking:
    'border-amber-600/25 bg-amber-50 text-amber-900 dark:border-amber-400/25 dark:bg-amber-500/10 dark:text-amber-300',
}

const DOTS: Record<ConnectionStatus, string> = {
  connected: 'bg-emerald-500',
  disconnected: 'bg-red-500',
  checking: 'bg-amber-500',
}

export function ConnectionBadge() {
  const { status, baseUrl } = useBackend()

  return (
    <span
      role="status"
      aria-live="polite"
      title={baseUrl ?? undefined}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
        STYLES[status],
      )}
    >
      {status === 'checking' ? (
        <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
      ) : (
        <span className={cn('size-2 rounded-full', DOTS[status])} aria-hidden="true" />
      )}
      {LABELS[status]}
    </span>
  )
}
