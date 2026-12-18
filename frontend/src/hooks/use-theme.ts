import { useCallback, useState } from 'react'

export type Theme = 'light' | 'dark'

/** Misma clave que usa el script en línea de index.html para evitar el parpadeo inicial. */
export const THEME_STORAGE_KEY = 'emotion_theme:v1'

const THEME_COLORS: Record<Theme, string> = {
  light: '#fafafc',
  dark: '#0c0c11',
}

function readTheme(): Theme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

function applyTheme(theme: Theme) {
  const root = document.documentElement
  // Evita que cada componente anime sus colores al cambiar de tema.
  const freeze = document.createElement('style')
  freeze.textContent = '*,*::before,*::after{transition:none!important}'
  document.head.appendChild(freeze)
  root.classList.toggle('dark', theme === 'dark')
  root.style.colorScheme = theme
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLORS[theme])
  // Fuerza el recálculo de estilos antes de volver a permitir transiciones.
  void window.getComputedStyle(root).opacity
  requestAnimationFrame(() => freeze.remove())
}

export function useTheme() {
  // index.html ya aplicó el tema antes del primer pintado; aquí solo lo leemos.
  const [theme, setTheme] = useState<Theme>(readTheme)

  const toggleTheme = useCallback(() => {
    const next: Theme = readTheme() === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Sin localStorage el tema dura solo esta sesión.
    }
    setTheme(next)
  }, [])

  return { theme, toggleTheme }
}
