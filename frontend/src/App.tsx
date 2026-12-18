import { ImageIcon, Video } from 'lucide-react'

import { AppHeader } from '@/components/app-header'
import { BackendProvider } from '@/components/backend-provider'
import { BackendUrlDialog } from '@/components/backend-url-dialog'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

export default function App() {
  return (
    <BackendProvider>
      <a
        href="#contenido"
        className="sr-only rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
      >
        Saltar al contenido
      </a>
      <div className="mx-auto flex min-h-dvh w-full max-w-[1200px] flex-col gap-6 px-4 py-5 sm:px-6 sm:py-8">
        <AppHeader />
        <main id="contenido" className="flex-1">
          <Tabs defaultValue="foto" className="gap-4">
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
              <Card>
                <CardContent className="py-10 text-center text-sm text-muted-foreground">
                  Aquí podrás subir una foto para analizarla.
                </CardContent>
              </Card>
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
