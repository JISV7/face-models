import { useState } from 'react'
import { ImageIcon, Video } from 'lucide-react'

import { AppHeader } from '@/components/app-header'
import { BackendProvider } from '@/components/backend-provider'
import { BackendUrlDialog } from '@/components/backend-url-dialog'
import { PhotoTab } from '@/components/photo/photo-tab'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

type Tab = 'foto' | 'video'

function readTab(): Tab {
  return new URLSearchParams(window.location.search).get('tab') === 'video' ? 'video' : 'foto'
}

export default function App() {
  // La pestaña activa se refleja en la URL (?tab=video) para poder enlazarla.
  const [tab, setTab] = useState<Tab>(readTab)
  const changeTab = (value: string) => {
    const next: Tab = value === 'video' ? 'video' : 'foto'
    setTab(next)
    const url = new URL(window.location.href)
    if (next === 'foto') url.searchParams.delete('tab')
    else url.searchParams.set('tab', next)
    window.history.replaceState(null, '', url)
  }

  return (
    <BackendProvider>
      <a
        href="#contenido"
        className="sr-only rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
      >
        Saltar al contenido
      </a>
      <div className="mx-auto flex min-h-dvh w-full max-w-[1200px] flex-col gap-6 px-4 py-5 sm:px-6 sm:py-8 short:gap-4 short:sm:py-5">
        <AppHeader />
        <main id="contenido" tabIndex={-1} className="flex-1 outline-none">
          <Tabs value={tab} onValueChange={changeTab} className="gap-4 short:gap-3">
            <TabsList>
              <TabsTrigger value="foto">
                <ImageIcon aria-hidden="true" />
                Foto
              </TabsTrigger>
              <TabsTrigger value="video">
                <Video aria-hidden="true" />
                Video
              </TabsTrigger>
            </TabsList>
            <TabsContent value="foto">
              <PhotoTab />
            </TabsContent>
            <TabsContent value="video">
              <Card>
                <CardContent className="py-10 text-center text-sm text-muted-foreground">
                  Aquí podrás subir un video para analizarlo.
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </main>
      </div>
      <BackendUrlDialog />
    </BackendProvider>
  )
}
