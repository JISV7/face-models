# Detección de emociones: frontend

Interfaz web (Vite + React + TypeScript + Tailwind v4 + shadcn/ui) para la demo de
reconocimiento de emociones. Se conecta al backend de `../backend` (FastAPI + DeepFace),
normalmente expuesto desde Colab con un túnel de Cloudflare.

## Desarrollo local (Windows, CMD)

```bat
cd frontend
npm install
npm run dev
```

Abre http://localhost:5173 y, en el diálogo "Conectar con el servidor", pega la URL del
backend (por ejemplo `http://127.0.0.1:8001` en local o la URL `https://….trycloudflare.com`
de Colab) y pulsa "Probar y guardar".

## Scripts

| Comando             | Qué hace                         |
| ------------------- | -------------------------------- |
| `npm run dev`       | Servidor de desarrollo           |
| `npm run typecheck` | Comprobación de tipos            |
| `npm run lint`      | Lint con oxlint                  |
| `npm run build`     | Compilación de producción (dist) |
| `npm run preview`   | Sirve la compilación localmente  |
