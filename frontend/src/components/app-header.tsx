import { Moon, ScanFace, Settings, Sun } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ConnectionBadge } from '@/components/connection-badge'
import { useBackend } from '@/hooks/use-backend'
import { useTheme } from '@/hooks/use-theme'

export function AppHeader() {
  const { openSettings } = useBackend()
  const { theme, toggleTheme } = useTheme()
  const themeLabel = theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div className="flex min-w-[16rem] flex-1 items-center gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm shadow-primary/30">
          <ScanFace className="size-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h1 className="text-lg leading-tight font-semibold tracking-tight text-balance sm:text-xl">
            Detección de emociones
          </h1>
          <p className="text-sm text-pretty text-muted-foreground">
            Analiza expresiones faciales en fotos y videos con <span translate="no">DeepFace</span>.
          </p>
        </div>
      </div>

      <div className="ml-auto flex items-center gap-1.5">
        <ConnectionBadge />
        <Button
          variant="ghost"
          size="icon"
          onClick={openSettings}
          aria-label="Configurar servidor"
          title="Configurar servidor"
        >
          <Settings aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label={themeLabel}
          title={themeLabel}
        >
          {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
        </Button>
      </div>
    </header>
  )
}
