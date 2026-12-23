# Pasarela de canales de BoTV y ParaguayTV

- Genera `canales/bo.json` y `canales/py.json`, que las apps leen desde jsDelivr (`jforco/iptv_pasarela@main`): cambiar la ruta o el esquema rompe las apps publicadas.
- Esquema y flujo: `..\TVCommon\.claude\skills\pipeline-canales\SKILL.md`. Pruebas: `npm test`.

## Entorno común

- Mapa de proyectos, conexiones y despliegue: `E:\code\publicador\README.md`.
- Infraestructura por defecto: GitHub + Cloudflare; si hace falta un proceso persistente, VM `e2-micro` de GCP con Docker, migrable a un VPS. Detalle en `E:\code\publicador\skills\infraestructura\SKILL.md`.
- Google Play y sitios de Cloudflare: `python E:\code\publicador\publicar.py` en los proyectos con `publicar.json` (skills en `E:\code\publicador\skills\`).
- Conexiones: `E:\code\publicador\conexiones.json`. No muestres ni copies credenciales.
- Publicar o desplegar de verdad (`--apply`) exige confirmación del usuario en ese turno.
- Commits de una sola línea, sin mencionar herramientas de IA.
