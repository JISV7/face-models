# Detección de emociones: frontend

Interfaz web de la demo de reconocimiento de emociones faciales. Analiza fotos (archivo o
cámara) y videos (archivo o cámara en vivo) con el backend de `../backend` (FastAPI +
DeepFace), normalmente expuesto desde Colab con un túnel de Cloudflare.

- Stack: Vite + React + TypeScript + Tailwind CSS v4 + shadcn/ui, fuente Geist e iconos Lucide.
- Una sola pantalla, sin router y sin variables de entorno: la URL del backend se pega en la
  propia interfaz y se guarda en `localStorage` (clave `emotion_api_base_url`).
- Los videos nunca se suben: el navegador extrae 1 fotograma por segundo y envía solo ese
  JPEG a `POST /api/v1/analyze`.

## Requisitos

- Node.js 20.19+ o 22.12+ (lo exige Vite; probado con Node 22.17).
- Un backend en marcha: local (ver abajo) o en Colab con túnel `https://….trycloudflare.com`.

## Correr en local (Windows, CMD)

### 1. Backend (opcional, si no usas Colab)

Desde la raíz del repositorio, con el entorno virtual ya creado según `backend/README.md`:

```bat
set PYTHONUTF8=1
.venv\Scripts\uvicorn.exe backend.app:app --host 127.0.0.1 --port 8001
```

`PYTHONUTF8=1` es necesario en Windows: DeepFace muestra emojis al descargar los pesos del
modelo y, con la consola en cp1252, la descarga falla y todas las fotos devuelven 0 rostros.

Para comprobar que el puerto está libre antes de arrancarlo:

```bat
netstat -ano | findstr :8001
```

### 2. Frontend

```bat
cd frontend
npm install
npm run dev
```

Abre http://localhost:5173. En el diálogo "Conectar con el servidor" pega la URL del backend
(`http://127.0.0.1:8001` en local o la URL `https://…` del túnel de Colab) y pulsa
"Probar y guardar".

Solo se aceptan URL `https://`, salvo `http://localhost` y `http://127.0.0.1` para pruebas
locales. Si el túnel cambia o deja de responder, la aplicación vuelve a abrir el diálogo con
el aviso "Servidor de Colab inaccesible: pega la nueva URL del túnel".

La cámara solo funciona en páginas seguras: `https://` o `localhost`.

## Scripts

| Comando             | Qué hace                                        |
| ------------------- | ----------------------------------------------- |
| `npm run dev`       | Servidor de desarrollo en http://localhost:5173 |
| `npm run typecheck` | Comprobación de tipos (`tsc -b`)                |
| `npm run lint`      | Lint con oxlint                                 |
| `npm run build`     | Compilación de producción en `dist/`            |
| `npm run preview`   | Sirve la compilación de `dist/` localmente      |

## Desplegar en Vercel

1. En Vercel, **Add New… → Project** e importa este repositorio de GitHub.
2. Configura el proyecto:

   | Ajuste           | Valor           |
   | ---------------- | --------------- |
   | Root Directory   | `frontend`      |
   | Framework Preset | `Vite`          |
   | Install Command  | `npm install`   |
   | Build Command    | `npm run build` |
   | Output Directory | `dist`          |

3. No hace falta ninguna variable de entorno.
4. Pulsa **Deploy**. Cada push a la rama configurada (y cada pull request) genera un
   despliegue nuevo.

También se puede desplegar desde la terminal con la CLI de Vercel:

```bat
cd frontend
rem Despliegue de vista previa
npx vercel
rem Despliegue de producción
npx vercel --prod
```

Al abrir la web desplegada, pega la URL `https://…` del túnel de Colab en el diálogo. El
backend ya permite peticiones desde cualquier origen (CORS `allow_origins=["*"]`), así que
no hay que configurar nada más. Una URL `http://localhost` no funciona desde la web
desplegada: es solo para pruebas locales.
