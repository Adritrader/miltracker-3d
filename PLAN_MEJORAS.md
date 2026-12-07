# LiveWar3D — Plan de mejoras (SEO, IA con Ollama, calidad de datos, negocio)

> Creado el **2026-12-01**. Documento de trabajo: aquí se recopilan bugs, mejoras, optimizaciones e ideas de negocio, y se marca lo que se va haciendo.
> Historial anterior: [CHECKLIST.md](CHECKLIST.md) y [AUDITORIA_2026-11.md](AUDITORIA_2026-11.md). Aquí solo se repite lo que sigue abierto y es prioritario.
>
> **Leyenda:** `[x]` hecho · `[ ]` pendiente · `[~]` hecho en parte · 🔴 crítico · 🟠 importante · 🟢 menor · 👤 lo tienes que hacer tú (paneles de Vercel, Cloudflare, Supabase, Railway…)
>
> **Cómo se ha revisado:** leyendo el código del commit `196bf2c` y consultando la web y la API de producción (`livewar3d.com` y el backend de Railway) el 2026-12-01.
> **Nada está commiteado:** todos los cambios están en el árbol de trabajo para que los revises (ver §9).

---

## Estado en producción (2026-12-01, commit `b999434`)

Desplegado en `main` y comprobado en vivo:

| | |
|---|---|
| ✅ Frontend | Bundle con clave `sb_publishable`, sin claves secretas ni email de admin; `/no-existe` → 404; `/briefings/` publicado |
| ✅ Alertas | 63 alertas, 63 IDs únicos (antes 79 con 44); 8 críticas (antes 44) |
| ✅ Aviones | 0 etiquetas falsas de portaaviones (antes 138 de 174) |
| ✅ RSS | 38/38 feeds leídos directamente |
| ❌ Clave antigua de Supabase | **Sigue siendo válida** (la API de administración la acepta). Falta desactivar las *legacy API keys* o rotar el JWT secret (detalle en `SEGURIDAD.local.md`) |
| ❌ Base de datos | `schema_missing`: falta ejecutar `setup_new_project.sql` |
| ⚠️ Gemini | **HTTP 429**: la clave de producción agotó su cuota diaria (el código anterior identificaba hasta 10 aviones/min). Se reinicia cada día; ahora la identificación en segundo plano tiene tope diario (`AI_INTEL_DAILY_BUDGET`, 200) para dejar cuota al análisis de amenazas. `/api/status` → `ai.lastError` |
| ⚠️ GDELT | 429 también desde Railway (penalización por las ráfagas anteriores). Ahora se hace 1 petición cada 5 min mientras dure; comprobar en unas horas que `sources.gdelt.status` vuelve a `ok` |

---

## 0. 🚨 Acciones urgentes (antes de desplegar nada)

Requieren tocar paneles externos, así que no las puedo hacer yo.

- [~] 🔴👤 **Claves de Supabase.** Detalle en `SEGURIDAD.local.md` (archivo local, fuera de git: el repositorio es público).
  - [x] Vercel usa ya la clave publicable (`sb_publishable_…`): el bundle de producción no contiene ninguna clave secreta (comprobado el 2026-12-01).
  - [x] Protección en código: `frontend/vite.config.js` **aborta el build** si `VITE_SUPABASE_ANON_KEY` es una clave `service_role` o `sb_secret_`.
  - [ ] **Falta desactivar las claves antiguas (JWT)**, porque la `service_role` publicada sigue siendo válida mientras no se desactiven (lo era en la última comprobación). Orden: (1) Supabase → Settings → API Keys → crear una **secret key** (`sb_secret_…`); (2) Railway → `SUPABASE_SERVICE_ROLE_KEY` = esa clave, y comprobar que `/api/status` sigue en `"database":"ok"`; (3) Supabase → *Legacy API keys* → **Disable JWT-based API keys**. Si se hace (3) antes que (2), el backend pierde la base de datos.
- [x] 🔴 **Base de datos de producción creada** (2026-12-01): `/api/status` → `"database":"ok"`, el historial ya guarda posiciones y la estela gratuita responde con datos. Comprobado con la clave publicable (la que tiene cualquier visitante): todas las tablas se ven vacías, no deja insertar ni borrar (RLS) y las funciones de analíticas dan `permission denied`. Con `profiles` creada, un pago en Stripe ya puede activar Pro → falta la compra de prueba (§7).
- [ ] 🔴👤 **Cloudflare bloquea a los buscadores de IA.** `GPTBot`, `ClaudeBot` y `PerplexityBot` reciben **403** en cualquier página, y Cloudflare antepone su `robots.txt` gestionado con `Disallow: /` para GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, Baiduspider… Todo el trabajo de `llms.txt` queda anulado. Cloudflare → *AI Crawl Control* / *Security → Bots*: desactivar "Block AI bots" y "Managed robots.txt", o permitir al menos los bots de búsqueda y cita (`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Perplexity-User`, `ClaudeBot`, `Claude-SearchBot`). Si se quiere bloquear solo el entrenamiento: bloquear `GPTBot`, `CCBot`, `Google-Extended`.
- [x] 🟠 `ADMIN_EMAILS` configurada en Railway. 👤 Por higiene, borrar `VITE_ADMIN_EMAILS` de Vercel (el código ya no la usa, así que no llega al bundle). Opcionales: ver §2.3.

---

## 1. SEO y tráfico

### Diagnóstico

- La web es una SPA con WebGL: de la home, Google indexa el `<noscript>` y las meta. Contenido indexable real: 6 páginas de conflicto + about/privacy/terms = **9 URL**. Con eso es muy difícil crecer.
- Las páginas de conflicto decían "Updated: July 2026" y no cambiaban desde septiembre: cero frescura en un tema de actualidad.
- Cualquier URL inexistente devolvía 200 con la app (soft 404).
- `www.livewar3d.com` responde 200 en vez de redirigir (contenido duplicado; el `canonical` lo mitiga).
- Bots de IA bloqueados por Cloudflare (§0).
- Cobertura de noticias muy sesgada a Oriente Medio: hoy **0 titulares** sobre Corea o el Mar de China Meridional en 72 h (ver §3).

### Hecho

- [x] 🟠 **Briefings diarios** — [scripts/generate-briefings.mjs](scripts/generate-briefings.mjs). Lee la API pública del backend (noticias, alertas, aviones, barcos, FIRMS), filtra por zona con el mismo clasificador que las alertas (fuera opinión, patrocinado y temas ajenos), pide a Ollama un resumen que **solo** puede usar esos titulares (cada punto enlaza a su fuente) y escribe:
  - bloque "Latest situation" en las 6 páginas de `/conflicts/` (entre marcadores `LIVE-BRIEF`), fecha visible y `dateModified`;
  - `/briefings/AAAA-MM-DD.html` (incluye además la zona Irán/Golfo, que no tiene página) y el índice `/briefings/`;
  - `sitemap.xml` regenerado con fechas reales.
  Ventana de 24 h, o 72 h si la zona tiene menos de 3 titulares (se indica en la página). Sin Ollama (o con `--no-ai`) genera la versión "lista de titulares con fuente".
  - **Generado ya el de hoy (2026-12-01) en modo `--no-ai`**, porque tu GPU estaba ocupada con otro proyecto. Para la versión con resúmenes: `node scripts/generate-briefings.mjs` cuando la GPU esté libre.
- [x] 🟠 **Página 404 real**: [frontend/public/404.html](frontend/public/404.html) + `vercel.json` (las rutas que no existen devuelven 404; `/` y `/briefings/` siguen igual). La SPA solo usa `/` (comprobado: OAuth y Stripe vuelven a `/`). ⚠️ Verificar tras desplegar: `curl -I https://livewar3d.com/no-existe` → 404.
- [x] 🟠 **Service worker (PWA) servía la app en cualquier navegación**: un visitante recurrente que abriera un briefing nuevo o una URL rota veía la SPA. Ahora solo responde con la app en `/` (`navigateFallbackAllowlist`) y las páginas estáticas ya no se precachean (precache 31 → 19 entradas).
- [x] 🟢 `index.html`: fuera la meta `keywords` de 60 términos ("war tracker 2025"…) y `revisit-after`, `distribution`, `target`, `coverage`, `geo.*`, `rating`… Añadido enlace a `/briefings/`.
- [x] 🟢 **Textos con datos falsos corregidos** (`index.html` FAQ/`noscript` y `llms.txt`): anunciaban **ACLED**, que no está activo en producción (y su licencia no permite uso comercial gratis), cadencias inventadas (noticias cada 15 min, conflictos cada hora…) y barcos "en vivo" cuando 131 de 142 son posiciones de puerto base. Ahora dicen lo que hay.
- [x] 🟢 Título dinámico de la pestaña: usaba campos inexistentes (`aircraft_type`, `icao`, `ship_type`), mostraba la altitud en metros como si fueran pies y nunca detectaba barcos (`type` es "Military"; el indicador es `type_entity`).

### Pendiente

- [ ] 🟠👤 **Redirigir `www` → apex** en Vercel → Domains ("Redirect to livewar3d.com", 308).
- [ ] 🟠👤 **Programar los briefings**: Programador de tareas de Windows, cada día a las 07:00: `node scripts/generate-briefings.mjs` y después `git add frontend/public && git commit -m "Daily briefing" && git push`. (Si prefieres que no dependa de tu PC: el mismo script puede correr en GitHub Actions con `--no-ai` o con Gemini.)
- [x] 🟠 **Enlaces directos a entidades** (`/?aircraft=ae1234`, `/?ship=…`): abren la ficha y vuelan hasta la entidad cuando llegan los datos (si ya no emite, aviso claro); la barra de direcciones sigue a la ficha abierta; botón **SHARE** en la ficha (menú nativo en móvil, portapapeles en escritorio) con evento `share` de GA4.
- [ ] 🟢 Vista previa propia al compartir un avión (OG image/título por entidad): requiere una función en el servidor (p. ej. Vercel Function que devuelva el HTML con meta de ese avión). Hoy se comparte con la vista previa genérica.
- [ ] 🟠 **Páginas por tipo de avión/buque** (`/aircraft/b52.html`, `/ships/uss-gerald-r-ford.html`) generadas en build con los datos que ya existen (`mediaLookup.js`, `shipWiki.js`). Long tail: "B-52 live tracker", "where is USS Gerald Ford now".
- [ ] 🟠 **Página de Irán / Golfo Pérsico** (ya aparece en los briefings y es la zona con más noticias) y otras: Sudán, Sahel, Báltico.
- [ ] 🟢 Versión en **español** de las páginas estáticas (`/es/…` + `hreflang`), traducida con Ollama.
- [ ] 🟢 **Widget embebible** (`/embed?region=red-sea`) para blogs y medios: backlinks.
- [ ] 🟢👤 Google Search Console + Bing Webmaster Tools: enviar el sitemap y revisar "rastreada, no indexada".

### Canales fuera del SEO

- [ ] 🟠 X: publicar el briefing diario (hilo + enlace a `/briefings/AAAA-MM-DD.html`) y capturas SITREP; ya existe `twitterService.js`.
- [ ] 🟠 Canal de Telegram/Discord con vuelos notables (bombarderos, E-4B, squawk 7700).
- [ ] 🟢 Reddit (r/OSINT, r/flightradar24…) respetando sus normas, con enlace directo a la entidad.
- [ ] 🟢 Newsletter semanal con el resumen de Ollama (falta envío y doble opt-in).

---

## 1.b Interfaz — orden y modernización (2026-12-01)

Revisado con capturas reales (Chrome sin interfaz, escritorio 1440×900 y móvil 390×844) antes y después de cada cambio.

### Hecho

- [x] 🟠 **Panel izquierdo**: de 6 tarjetas apiladas (que se salían de la pantalla) a una sola con cifras grandes (aviones · barcos *en vivo* · alertas), estado de la fuente, y secciones plegables "Layers" (abierta) y "Filters" (cerrada; indica si hay filtros activos), que recuerdan su estado. Fuera el reloj "T+" y la animación de radar. Interruptores accesibles (`role="switch"`).
- [x] 🟠 **Tipografía**: Inter para textos; Share Tech Mono solo para cifras y lecturas técnicas. Ningún texto por debajo de 10 px (antes ~220 usos de 7–10 px).
- [x] 🟠 **Panel de alertas**: tarjetas legibles (severidad como etiqueta, fuente, titular en texto normal, "Show on map" / "Read source", credibilidad con el detalle en el tooltip), pestañas tipo segmento.
- [x] 🔴 **El análisis de IA no se mostraba en ningún sitio**: la vista existía pero ninguna pestaña la usaba, aunque es una función Pro anunciada. Nueva pestaña **"AI brief"** (Pro).
- [x] 🟠 **Duplicados fuera**: contadores repetidos en la barra inferior (escritorio), botón flotante "Upgrade to Pro" (ya está "Go Pro" arriba), pie legal duplicado escondido bajo la barra, marca de agua de fuentes.
- [x] 🟠 **Móvil**: el botón de menú ya no tapa "Log in"; Legend y mapa base son iconos compactos; menú lateral con buscar, entrar y enlaces legales (antes no había enlaces legales visibles en móvil).
- [x] 🟢 Estilo común: paneles translúcidos con borde suave y esquinas redondeadas (`.hud-panel`, `.ui-chip`, `.hud-btn`), sin las esquinas verdes decorativas; la trama de "scanlines" ya no cubre modales ni fotos.
- [x] 🟢 Ficha de entidad: cabecera clara (tipo + nombre), botones en una fila ("Fly to", "Track", "Share", "Satellite PRO", "Trail PRO").
- [x] 🟢 Modal de precios y banner de cookies: sin mayúsculas gritadas, ✓/— en vez de "+"/"--", botón de cierre real, el botón de compra cabe en 900 px.
- [x] 🟢 Globo: iconos de bases a ~14 px con el zoom por defecto (antes ~30 px tapaban aviones y zonas); las zonas solo muestran "N REPORTS · 72H" si hay informes; las zonas grandes cuentan noticias de nivel país (Ucrania ya no sale con 0).
- [x] 🟢 Datos: fechas de publicación en el futuro (feeds que ponen hora local como UTC) se sustituyen por la hora de llegada — salían como "just now" durante horas.

### Segunda pasada (hecha)

- [x] 🟢 Barra inferior: etiquetas en texto normal ("Cursor", "Altitude", "UTC"), botones con nombre claro ("Reset view", "Share view", unidad "kt / km/h"); la cinta pasa a "Latest news" en Inter.
- [x] 🟢 Modales de texto (login, cuenta, legal, newsletter, noticias agrupadas) en Inter.
- [x] 🟠 **Contraste**: nuevo color `hud-muted` (#7d8ba1, ~5,2:1 sobre el panel, AA) para el texto secundario; el gris usado antes en los componentes nuevos (`slate-500`) daba ~3,9:1.
- [x] 🟠 **Accesibilidad de los 8 modales** (`hooks/useDialog.js`): `role="dialog"` + `aria-modal` + etiqueta; Escape cierra solo el modal superior (pila) y ya no cierra también la ficha que hay detrás; el foco entra, no sale con Tab y vuelve al botón que lo abrió. Probado en Chrome: foco dentro tras 30 Tabs, cierre con Escape, sin errores.

### Tercera pasada (hecha)

- [x] 🔴 **Nombres duplicados en el mapa oscuro**: la base de Esri ya trae países y mares, y la capa superpuesta (`World_Boundaries_and_Places`) los volvía a pintar; en el globo 3D cada capa carga un nivel de detalle distinto y salían dobles y desplazados ("Castilla y León", "Aragón", "Gulf of Valencia"…). Ahora: base + `World_Dark_Gray_Reference` (capa de ciudades de Esri pensada para esa base, sin países). Comprobado con capturas en Europa, España y el Levante. "Night" = solo la base.
- [x] 🟠 **SITREP Pro rehecho** (`SitrepReport.jsx`): nivel de amenaza y resumen de la IA, alertas por severidad, aviones en vuelo por función, vuelos notables (bombarderos, E-4B, squawk 7700…), barcos con AIS y **desglose por zona** (alertas, aviones, barcos y titular principal), lista de vigilancia; **Copy** / **Download (.md)** para informes y Discord. Antes: solo contaba alertas y llamaba "regiones" a las fuentes.
- [x] 🟠 **Nuevas funciones Pro**: **zonas vigiladas** (eliges zonas de conflicto o "mi vista actual" y tipos de avión; aviso en pantalla + notificación del navegador + registro de eventos; los squawk de emergencia siempre avisan) y **exportar a CSV** aviones y barcos visibles.
- [x] 🟠 **Anuncios para el plan gratuito**: las páginas de conflicto y los briefings diarios (las que traen tráfico de buscadores) no llevaban ningún anuncio; ahora llevan el In-Page Push de Monetag. En la app, formatos extra configurables sin tocar código con `VITE_MONETAG_TAGS` en Vercel (ver `frontend/.env.example`; `desktopOnly` para el Popunder, nunca en móvil).
- [x] 🟠 **Texto corrompido en lo que se comparte en redes**: los 12 mensajes de compartir de la captura empezaban por "??"/"???" (emojis rotos por la codificación) y el botón decía "Twitter / X ?". Arreglado; el botón pasa a llamarse **"Snapshot"** (antes "SITREP", que se confundía con el informe).
- [x] 🟢 Analítica Pro ("Analytics", antes "INTEL"), barra de seguimiento, línea temporal, pestaña de zonas, menú de usuario, búsqueda, cámaras, satélite y avisos al estilo nuevo; contraste AA en el panel de analítica (había textos al 20–30 % de opacidad).
- [x] 🟢 `PricingModal.jsx` eliminado (no se usaba).
- [x] 🟢 Vista previa Pro en desarrollo (`localStorage lw3d_dev_pro=1`, solo con `vite`; no existe en el build de producción) para revisar los paneles de pago.

### Pendiente

- [ ] 🟢 La ficha de entidad mantiene la tabla de datos en mono a propósito (lectura tipo HUD).
- [x] 🔴 **Texto mínimo legible**: de 257 usos de 8–10 px (auditoría) a 0. Todo el texto de paneles y fichas pasa a ≥ 11 px (ejes de gráficas incluidos); solo quedan las etiquetas "PRO" de 10 px. En la cuenta, los textos al 30–40 % de opacidad (contraste < AA) pasan a `hud-muted`. Comprobado en pantalla: ficha de avión, panel lateral, SITREP y analíticas.
- [x] 🟢 **Zoom permitido**: quitado `user-scalable=no, maximum-scale=1`. El globo sigue recibiendo los gestos (`touch-action: none` en el canvas, ahora también en tablets), los controles no hacen zoom con doble toque (`touch-action: manipulation`) y los campos miden 16 px en pantallas táctiles para que iOS no amplíe al enfocarlos. 👤 Probar en un iPhone.
- [x] 🟠 **Antigüedad de los datos** en el panel izquierdo: "adsb.lol · 15s ago" en verde; ámbar a partir de 3 min ("Aircraft data delayed"); rojo a partir de 10 min ("Aircraft feed delayed — last positions 12m ago") con una explicación; "Offline — reconnecting" si se cae el socket. Se calcula con la posición más reciente realmente recibida (`lastSeen`), no con la hora del último sondeo, y sigue contando aunque no lleguen datos (antes se quedaba congelado justo cuando la fuente caía).
- [x] 🟢 Un fallo de capa ya no la hace desaparecer en silencio: aviso con botón "Reload" (§4).
- [ ] 🟠👤 **El CI de GitHub no llega a ejecutarse** desde el 2026-12-01 (los trabajos fallan sin ejecutar ningún paso): suele ser límite de gasto/facturación de GitHub Actions o Actions desactivado. Revisar en GitHub → Settings → Billing / Actions.

## 1.c Analíticas (Pro) — rediseño y datos claros (2026-12-01)

- [ ] 🔴👤 **Ejecutar [backend/migrations/006_analytics_v2.sql](backend/migrations/006_analytics_v2.sql)** en el SQL Editor de Supabase (crea 3 funciones solo para el backend). Sin ella el panel funciona, pero muestra "posiciones registradas" en vez de aviones únicos y avisa de que las cifras son aproximadas.
- [x] 🔴 **Las cifras contaban posiciones, no aviones.** "Actividad por hora" y "altitud" sumaban posiciones (una cada ~10 min por avión en movimiento), así que 30 aviones en una hora parecían 180. Nuevo `/api/analytics/overview` (una llamada en vez de 10): aviones y buques **únicos** por hora y en la ventana, por país, tipo y rol, aviones más observados con su tiempo de vuelo aproximado, y desde cuándo hay historial. Las respuestas de Supabase se paginan (máximo 1.000 filas por petición: los cálculos anteriores en JS pedían 50.000 y se truncaban sin avisar).
- [x] 🔴 **País vacío en el 100 % de los aviones** (el feed ADS-B no lo trae): "Flota por país" solo podía mostrar "Unknown". Ahora se deduce del **bloque ICAO de la dirección del transpondedor** (tabla oficial por Estado, `icaoCountry.js`, en backend y frontend). Comprobado con 326 aviones reales: los indicativos cuadran (RCH→EE. UU., RRR→Reino Unido, GAF→Alemania, BAF→Bélgica, PLF→Polonia, NATO→Luxemburgo, donde están matriculados los AWACS de la OTAN); solo 2 sin país (direcciones no ICAO).
- [x] 🔴 **La función anterior asignaba mal los países en el mapa y en los filtros**: Corea del Sur salía como Arabia Saudí, Rumanía como Suecia, Israel/Corea mezclados, y no reconocía a la Luftwaffe (3E/3F) ni a Bélgica (44F). Los filtros de país y de alianza (NATO / Adversarios) excluían esos aviones. Además la lista de la OTAN tenía 11 de 32 miembros.
- [x] 🟠 **Roles más fieles** (mapa, leyenda, SITREP, zonas y analíticas): nuevo rol **Trainer** (T-6, T-38, Hawk, PC-21…: el 30 % del tráfico; antes eran "Other" o, peor, "Fighter / Attack"); helicópteros que no se reconocían (AW109/139/169, AW101, Bell 212/429…); aviones de línea y turbohélices militares como **Transport**; "Other" pasa a llamarse "Utility, VIP & other" (≈ 20 %, King Air, Gulfstream, Falcon). Nombres legibles para 73 tipos frecuentes (308 de 312 aviones con nombre). Los transmisores de tierra (`TWR`) ya no cuentan como aviones.
- [x] 🟠 **Panel rediseñado** con la guía de visualización: un único selector de periodo (6 h, 24 h, 48 h, 7 días) para todas las pestañas; cada gráfico dice qué cuenta y en qué ventana; barras ordenadas con nombres en vez de tartas; un eje por gráfico (altitud y velocidad separadas); vista de tabla en cada gráfico; colores validados (daltonismo y contraste) sobre el fondo real; severidad siempre con icono + nombre; unidades en ft/kt como el resto de la app; avisos claros si el historial no cubre todo el periodo o si la base de datos falla. Pestañas: Overview, Alerts, Events, News, AI briefs, Flight history (desde "Most observed aircraft" se abre el historial de un avión).
- [x] 🟠 **El historial de un avión no se dibujaba en el globo** (y "volar a" una alerta fallaba): el panel usaba `window.Cesium`, que nunca se define. Corregido.
- [x] 🟢 El evento `open_analytics` de GA4 se enviaba al cargar la página (el panel se monta siempre); ahora solo al abrirlo.
- [x] 🟢 Botón dentro de otro botón en el panel de alertas móvil (campana de notificaciones): HTML inválido que disparaba las dos acciones.

## 2. IA con Ollama

### 2.1 Situación

- Antes toda la IA usaba **Gemini** (análisis de amenazas cada ~30 min e identificación de aviones).
- En local tienes **Ollama** con `qwen3.5:9b` (Q4_K_M, 6,6 GB) en una **GTX 1070 Ti de 8 GB que compartes con otros proyectos**. Con contexto de 16k el modelo no cabía entero en la GPU (14 % en CPU); con 4k sí.
- El backend de producción está en Railway y Ollama en tu PC, así que hay dos formas de conectarlos:
  1. **Generación local** (sin exponer nada): el script de briefings corre en tu PC y publica HTML estático. Es lo que alimenta el SEO.
  2. **Ollama como proveedor del backend**: Cloudflare Tunnel + Cloudflare Access (§2.3). Si tu PC está apagado o la GPU ocupada, el backend pasa solo a Gemini y, si tampoco, a las reglas locales.

### 2.2 Hecho

- [x] 🟠 **Capa de proveedores** [backend/services/llm.js](backend/services/llm.js): `generateJSON()` prueba los proveedores en orden (`AI_PROVIDERS=ollama,gemini`), con salida JSON forzada por esquema (Ollama `format`, Gemini `responseMimeType`), `think:false` (qwen3.5 si no gasta el presupuesto razonando; reintenta sin él si el modelo no lo admite), y pensada para una GPU compartida: **una petición a la vez**, contexto 4096, `keep_alive` 5 min, y **circuit breaker** (si Ollama falla o no responde se salta 1 → 2 → 4… 15 min, sin añadir latencia).
- [x] 🟠 Análisis de amenazas ([aiDanger.js](backend/services/aiDanger.js)) e identificación de aviones ([aiAircraftIntel.js](backend/services/aiAircraftIntel.js)) pasan por esa capa; la respuesta indica proveedor y modelo. Las coordenadas que devuelve el modelo se validan; "Unknown"/"N/A" pasan a `null`.
- [x] 🔴 **El sondeo de aviones esperaba hasta 5 llamadas a Gemini en serie** (15 s cada una) antes de emitir posiciones: hasta 75 s de retraso en el mapa. Ahora la identificación va en una cola en segundo plano.
- [x] 🟠 **Revisión de titulares con IA** ([newsClassifier.js](backend/services/newsClassifier.js)): por lotes de 12, decide si cada titular es un evento militar real, su severidad, si es opinión/política y el lugar; resultado cacheado por titular (3 días). Corrige severidades y ubicaciones de §3. El mapa se actualiza al momento con las reglas y **los tuits esperan al resultado revisado**, para no tuitear un falso "critical". Por defecto solo con Ollama (`AI_CLASSIFY_NEWS=auto`).
- [x] 🟢 `/api/status` incluye `ai` (proveedores, estado de Ollama/Gemini, último modelo usado). Textos de la UI ya no dicen "(Gemini)".
- [x] 🟢 Variables documentadas en [backend/.env.example](backend/.env.example).

**Verificado:** 6 tests contra un servidor que imita la API de Ollama (esquema, cabeceras de Cloudflare Access, circuit breaker, cola, reintento sin `think`…) y una prueba de humo del backend completo, aislado (sin Twitter/Supabase/Stripe), con noticias y aviones reales: 3 lotes de titulares revisados, 21 alertas reclasificadas y análisis de amenazas por la vía Ollama.
**No verificado:** la calidad de las respuestas del `qwen3.5:9b` real (la GPU estaba ocupada; mi primera prueba no respondió en 2 min con contexto 16k). Primera prueba recomendada: `node scripts/generate-briefings.mjs --dry-run` con la GPU libre.

### 2.3 Cómo usarlo

**Local:** en `backend/.env` → `OLLAMA_URL=http://localhost:11434` y `OLLAMA_MODEL=qwen3.5:9b`.

**Briefings:** `node scripts/generate-briefings.mjs` (con `--dry-run` muestra el resultado sin escribir; `--no-ai` sin Ollama). Cada zona tarda lo que tarde el modelo en ~150 palabras; con la GPU libre deberían ser segundos.

**Producción con tu Ollama (opcional):**
1. `cloudflared tunnel create ollama` → `ollama.livewar3d.com` → `http://localhost:11434`.
2. Zero Trust → Access → Application para ese host, política *Service Auth*, crear un **service token**.
3. Railway: `OLLAMA_URL=https://ollama.livewar3d.com`, `OLLAMA_CF_ACCESS_CLIENT_ID`, `OLLAMA_CF_ACCESS_CLIENT_SECRET`, `AI_PROVIDERS=ollama,gemini`, y si quieres `AI_ANALYSIS_INTERVAL_MIN=10`.
4. **Nunca** publicar Ollama sin Access: no tiene autenticación propia.

### 2.4 Pendiente / ideas

- [ ] 🟠 Traducción al español de briefings y fichas con Ollama.
- [ ] 🟢 Resumen "últimas 24 h" por región dentro de la app.
- [ ] 🟢 Usar la visión de qwen3.5 para comprobar que la foto de Wikipedia/Planespotters corresponde al tipo de avión o buque.
- [ ] 🟢 Para los briefings (no son en tiempo real) se puede probar un modelo mayor si la VRAM lo permite.

---

## 3. Calidad y exactitud de los datos

Comprobado en vivo el 2026-12-01 (176 aviones, 142 barcos, 100 noticias, 79 alertas).

### Hecho

- [x] 🔴 **Barcos: 131 de 146 eran inventados.** El "catálogo" de `militaryMMSI.js` tenía MMSI de relleno (224123001, 273123001, 412123001…) y posiciones de "despliegue" escritas a mano con la hora actual, incluidos buques ya dados de baja (USS San Jacinto, 2023) y portaaviones que no estaban donde se pintaban. Además, la consulta REST a aisstream no existía (aisstream solo tiene WebSocket) y la suscripción por MMSI nunca recibía nada. Ahora [aisLive.js](backend/services/aisLive.js) mantiene **una conexión permanente al feed global de aisstream** (~20 mensajes/s) y marca un buque como militar si declara tipo AIS 35, si su nombre lo dice ("WARSHIP", "NATO …") o si lleva prefijo naval **y** su MMSI es de esa bandera ("HMS" solo con MMSI británico: sin esa comprobación "LE BOUGAINVILLE", un crucero, pasaba por buque irlandés). Bandera por MID ([mmsiCountry.js](backend/services/mmsiCountry.js)), hora real del informe AIS, y Noruega/Finlandia como antes (con su hora real; Kystverket cambió de dominio). Prueba en vivo: **36 buques reales en 5 min**, 72 al cabo de 20 (grupo OTAN al sur de Bornholm, HMS Dagger y Cutlass en Gibraltar, Toulon, Brest, Kiel, Den Helder, Norfolk, San Diego…). Los buques amarrados juntos se dibujan cada uno con su icono (sin agrupar; ver 2026-12-04).
- [x] 🟠 **Portaaviones por nombre exacto** ("FORD", "WASP" o "LINCOLN" marcaban cualquier barco con esa palabra) y un callsign de escuadrón ya no afirma en qué portaaviones vuela (las alas rotan; además CVW-1 y CVW-8 estaban cruzados).
- [x] 🔴 **Cámaras: ninguna de las 49 funcionaba.** La mayoría de IDs de YouTube no existían, dos eran de otros sitios (Namibia, Wyoming) y las de Kyiv eran emisiones terminadas. Las webcams urbanas de Ucrania se apagaron en 2022 por seguridad, así que Ucrania y Oriente Medio usan retransmisiones multicámara (marcadas como tales). Lista nueva de **27 emisiones comprobadas** ([cameraService.js](backend/services/cameraService.js)): puertos y estrechos (Gibraltar/Ceuta, Malta, Portsmouth, San Diego, Yokosuka, Keelung, Kaohsiung, Helsinki…), ciudades (Jerusalén, Taipéi, Seúl, Busan, Tallin, Hong Kong) y **9 canales de noticias 24/7** (Al Jazeera, DW, France 24, Euronews, TRT World, i24NEWS, CNA, ABC Australia, NBC News NOW). El servidor las revisa cada 30 min (API de YouTube si hay `YOUTUBE_API_KEY`, si no la página pública), oculta las caídas y sigue solo a los canales de TV cuando cambian de emisión. Visor con fuente, "confirmada en directo hace X min" y enlace a YouTube; embebido `youtube-nocookie`. `npm run cameras:check` para mantener la lista.
- [x] 🔴 **Timeline: los aviones reproducidos salían a ras de suelo, sin color de rol ni país** (los fotogramas solo guardaban `alt`/`v`/`flag` y las capas leen `altitudeFt`/`aircraftType`/`country`), y cada petición enviaba **~9 MB** (120 fotogramas con objetos completos). Ahora formato compacto (posiciones por fotograma, datos fijos una vez por avión) por HTTP con gzip (`GET /api/timeline`, Pro): ~4,5× menos antes de comprimir. Se recarga al abrir el panel si tiene más de 1 min y muestra un aviso si falla.
- [x] 🟠 **Zonas de peligro con geografía real.** Los contornos a mano tenían una docena de vértices: "Ucrania" cubría Moldavia, el mar Rojo cruzaba Egipto y Arabia. Ahora fronteras y mares de Natural Earth (dominio público; Crimea incluida en Ucrania), bandas calculadas en las fronteras Irak–Siria y OTAN–Rusia, relleno suave por severidad, borde nítido (discontinuo en las de vigilancia) y etiquetas legibles a escala regional. 47 KB, cargados al usarse ([script](frontend/scripts/build-danger-zones.mjs)).
- [x] 🟠 **18 fuentes de noticias nuevas** comprobadas una a una (38 → 56): NPR, NYT, Washington Post, FT, Euronews, Le Monde, The National, Africanews, The Moscow Times, Meduza, Ukrinform, Radio Free Asia, UK MoD, US DoD, Defense One, Air & Space Forces Magazine, UK Defence Journal y The Aviationist. Cada noticia lleva el tipo de fuente (**Oficial**, **Prensa de defensa**, **Análisis**) junto al nombre.
- [x] 🔴 **IDs que colisionaban: se perdían noticias sin avisar.** El ID de una noticia eran los 40 primeros caracteres de la URL codificada y el de una alerta los 18 primeros bytes: **todos los artículos de Breaking Defense de 2026 compartían un ID** (cada uno nuevo se descartaba como "ya guardado") y **22 alertas de Times of Israel tenían el mismo ID** (79 alertas, 44 IDs distintos), lo que rompía el archivo histórico, la deduplicación de tuits y las claves de React. Ahora: hash SHA-1 de la URL completa.
- [x] 🟠 **Fuentes de noticias revisadas una a una en vivo** y lectura directa de RSS (antes todo pasaba por `rss2json.com`, ~8.000 llamadas/día a un tercero). Muertas o rotas sin que nadie lo supiera: Reuters (el feed ya no existe), Jerusalem Post (parado desde junio de 2025), Kyiv Independent y Stars and Stripes (404), ISW (403), Military Times, Iran International, i24 y The Defense Post (devuelven HTML). Añadidas: Yonhap, NK News, Korea Herald, Taipei Times, The Diplomat, SCMP, Inquirer, Japan Times, Naval News, Defence Blog, Long War Journal, Ukrainska Pravda, Radio Dabanga, DW, France 24, UN News. Resultado en la prueba: 128 → 222 noticias relevantes y de 0 a 13 titulares de Asia-Pacífico. Los medios generalistas necesitan un término militar (un nombre de país ya no basta). `/api/status` → `sources.rss` lista feeds caídos o parados.
- [x] 🟠 **Zonas de conflicto con etiquetas fijas**: "Kuwait / US Base (Under Attack)" y "Cyprus (RAF Akrotiri Attacked)" (de marzo) pasan a nombres neutros, y cada zona muestra en el globo **cuántas noticias geolocalizadas tiene en 72 h** (solo las situadas en un lugar concreto, no en el centro de un país). Las noticias guardadas se re-geolocalizan al arrancar.
- [x] 🔴 **138 de 174 aviones aparecían como "operando desde un portaaviones"** (56 "desde el USS George Washington", 49 "desde el USS Kearsarge"…). Tres fallos en [carrierAirWing.js](backend/services/carrierAirWing.js): el rango hex `AE0000–AFFFFF` es **todo** el bloque militar de EE. UU. (no solo la Navy) y se enlazaba al portaaviones más cercano a cualquier distancia; la regla de proximidad usaba "≤ 3000 ft **o** en vuelo"; y los portaaviones usados eran las posiciones de **puerto base**, no reales. Ahora: solo portaaviones con AIS en vivo, avión en vuelo y bajo, tipo embarcable, y callsigns de escuadrón con formato exacto. Con los datos de hoy: 0 etiquetados (no hay portaaviones con AIS en vivo).
- [x] 🔴 **Noticias sindicadas duplicadas**: la misma nota de AP aparecía **10+ veces** como alertas críticas distintas. Deduplicación por historia (título normalizado, sin sufijos de agencia o "and other Mideast news"), también contra lo ya almacenado. En la prueba: 100 noticias → 68 alertas antes, 46 después.
- [x] 🔴 **Geocodificadores con errores de bulto** (4 copias: `newsService.js`, `aiDanger.js`, `conflictService.js` y `newsGeocoder.js` del frontend): buscaban subcadenas, así que "women" → **Omán**, "Nigeria" → **Níger**, "bin Laden"/"maiden" → **Adén**, y lo genérico ganaba a lo concreto ("South China Sea" → **centro de China**, "Kherson, Ukraine" → centro de Ucrania). Ahora: palabra completa, lo más específico primero, y una coincidencia contenida en otra más larga se ignora. "NATO" ya no se pinta en Bruselas.
- [x] 🟠 **Severidad inflada**: 44 de 79 alertas eran "critical" (opinión y política incluidas). Reglas nuevas (crítico exige un hecho cinético; muertes sin contexto bélico no cuentan; opinión baja un nivel; patrocinado fuera) → 17 de 100. Más la revisión con IA (§2.2).
- [x] 🟠 **Filtro de relevancia por subcadena**: "war" coincidía con "award"/"software", "dead" con "deadline", "tank" con "think tank".
- [x] 🟠 **GDELT casi siempre devolvía 429**: se lanzaban ~90 consultas cada 10 min, hasta 19 a la vez, y GDELT admite 1 cada 5 s (confirmado: 429 "Please limit requests to one every 5 seconds"). Además las consultas exigían *todas* las palabras ("military ukraine russia war airstrike"). Ahora una cola común ([gdeltClient.js](backend/services/gdeltClient.js)) con 5,5 s entre peticiones, pausa de 5 min tras un 429 y 11 consultas agrupadas con `OR`. ⚠️ **No verificado en vivo**: mi IP quedó penalizada por GDELT tras la prueba; comprobar en los logs de Railway que aparece `[GDELT-NEWS] Got N raw articles`.
- [x] 🟠 Aviones sin callsign (el backend pone el literal `UNKNOWN`) **compartían una sola identificación de IA**. Ahora se usa el código ICAO.
- [x] 🟠 Posiciones de noticias con `Math.random()`: los pines saltaban en cada sondeo. Ahora desplazamiento estable.
- [x] 🟢 Titulares con entidades HTML (`&#8217;`) y espacios rotos de GDELT ("Tolyatti , Nizhnekamsk"); los eventos GDELT-GEO sin nombre usaban la consulta como título.
- [x] 🟢 `daily_stats` guardaba el último valor del día; ahora el **máximo** (sembrado desde la fila existente tras un reinicio).
- [x] 🟠 **Capa "Military strength"** (2026-12-07; apagada por defecto, en Layers): un círculo por país en las 40 primeras potencias por gasto militar más Corea del Norte, Taiwán, Egipto y Emiratos (44), con el área proporcional al gasto anual. Al pulsarlo: gasto y % del PIB (SIPRI 2025, vía Banco Mundial), personal activo/reserva/paramilitar (IISS Military Balance 2024–25), equipo aproximado (aviones de combate, helicópteros de ataque, carros, portaaviones, destructores, fragatas, corbetas, submarinos; IISS 2020 y Flight Global 2023), cabezas nucleares (SIPRI 2025), foto y resumen de Wikipedia de sus fuerzas armadas. Cada dato lleva su fuente y año; Rusia y Ucrania avisan de que el equipo es anterior a 2022. Las cifras de equipo son las más flojas: no hay una fuente abierta y actual (Global Firepower e IISS tienen derechos), por eso salen como "approx.". Datos en [military-strength.json](frontend/public/data/military-strength.json), generados por [build-military-strength.mjs](scripts/build-military-strength.mjs) (`node scripts/build-military-strength.mjs` para actualizarlos; las revisiones de Wikipedia quedan fijadas). Licencia CC BY-SA 4.0 por los datos de Wikipedia, citada en la ficha. 5 tests.
  - **Más visual** (2026-12-07): ficha nueva ([ForcesCard.jsx](frontend/src/components/ForcesCard.jsx)) con siluetas propias de perfil ([forceSilhouettes.js](frontend/src/utils/forceSilhouettes.js): caza, helicóptero de ataque, carro, portaaviones, destructor, fragata, corbeta, submarino, anfibio, soldado y trébol nuclear), gasto destacado con su puesto mundial y % frente al primero, barra de personal activo/reserva/paramilitar, una tarjeta por tipo de material con su cifra, su puesto entre los 44 y una barra frente al mayor, y bloque nuclear en ámbar. En el globo, círculos con halo y una insignia nuclear en los 9 países con armas nucleares. 2 tests más.
- [x] 🟢 Tras un reinicio las alertas quedaban vacías hasta que llegaba una noticia nueva; ahora se calculan al arrancar.

### Pendiente

- [ ] 🟠 **Severidad de las zonas aún fija** (critical/high/medium editorial). Con el recuento de 72 h ya disponible se puede bajar de nivel una zona sin informes durante semanas, o revisarla a mano con fecha.
- [ ] 🟢 Más fuentes para África (Sahel, Somalia) y Myanmar: las probadas (Sudan Tribune 403, Garowe Online 404) no sirven.
- [x] 🟠 **Rutas de barcos mal dibujadas** (2026-12-03). Cada navegador guardaba en IndexedDB los puntos que iba viendo **sin su hora**: la ruta de ayer se unía a la de hoy con una recta (a veces cruzando tierra) y un buque que salía de cobertura 2 h reaparecía con un salto. Ahora el servidor guarda la ruta de cada buque con la **hora del informe AIS** ([shipTracks.js](backend/services/shipTracks.js), 6 h, en disco entre despliegues; `/api/ships/tracks`), solo añade puntos más nuevos (dos fuentes alternando no hacen ir y venir la línea), ignora el temblor del GPS en el amarre (<150 m) y **corta la ruta** si pasan más de 45 min sin informe o el salto supera 45 nudos (MMSI reutilizado o posición errónea). El mapa dibuja solo el último tramo continuo; los rastros antiguos de IndexedDB se borran.
- [x] 🟠 **Barcos amarrados juntos sin agrupar** (2026-12-04): se quitó la insignia con el número y la lista (no gustaban). Cada buque tiene siempre su icono; los **nombres se colocan sin pisarse** (primero los seguidos, luego los de informe reciente, los antiguos al final) y al acercarse aparecen los demás. Si varios buques están en el mismo punto, **cada clic en ese punto abre el siguiente**. Probado con datos reales en Den Helder (8 buques): clics sucesivos abren LANDTDIEP → NIEUWEDIEP → GOUWE.
- [x] 🟢 **Antigüedad visible**: la etiqueta añade "· N min ago" si el último informe AIS tiene más de 30 min, y el icono se atenúa pasada 1 h; el servidor deja de mostrar buques sin informe en 3 h. Mediana real de antigüedad: ~10 min; ~10 % tiene más de 80 min (fuera de cobertura de receptores costeros).
- [ ] 🟠👤 **`AISSTREAM_KEY` en Railway**: sin ella solo hay barcos de Noruega y Finlandia. `/api/status` → `sources.ais` muestra conexión, mensajes/min y buques. Cobertura de aisstream: sobre todo Europa y Norteamérica; muchos buques de guerra apagan el AIS.
- [ ] 🟠 **Territorio ocupado (Rusia en Ucrania)**: técnicamente es una capa de polígonos diaria, pero los datos tienen dueño. DeepStateMap permite uso comercial de su material visual con atribución, pero su **API requiere aprobación previa para uso comercial** (formulario en `api.deepstatemap.live/request`); ISW publica con copyright sin licencia abierta. 👤 Pedir permiso a DeepState antes de construirlo.
- [ ] 🟢 `YOUTUBE_API_KEY` (opcional, gratis): la revisión de cámaras usa la API oficial en vez de la página pública (más fiable desde Railway).
- [x] 🟠 **Severidad de alertas** (2026-12-04): con las 79 alertas reales del momento, 31 eran "high" y la mayoría eran noticias de defensa (Noruega elige un helicóptero, la Fuerza Aérea cambia una política, un veterano recoge historias) y 3 "critical" no eran hechos ("Five ways European defense has changed since Russia's invasion", "Zelensky: Ukraine needs more F-16s…"). Ahora "high" exige además un lugar en conflicto, un grupo armado o escalada (despliegue, choque, incursión, amenaza); compras/peticiones/programas bajan un nivel; accidentes sin combate no son ataques; "invasion" como fondo ya no es un hecho; se reconocen "bombards" y "direct … hit". Resultado con las mismas 79: critical 10→9, high 31→15. Tras desplegar, con las noticias del día: una palabra de ataque solo cuenta con contexto militar o de zona en conflicto ("Vatican report finds 'explosion' of cases", el incendio de una petroquímica en Argentina) y "torpedo" solo si se torpedea un barco ("torpedo attempt" en la política israelí); encuestas y compras ("Norway chooses British helicopters") bajan a medium. Titulares reales añadidos a [data-quality.test.mjs](backend/test/data-quality.test.mjs). (En producción no hay IA revisando: todas las alertas son de reglas.)
- [~] 🟠 Solo una fuente de aviones aporta datos a la vez (hoy `adsb.fi` o `adsb.lol`). La antigüedad de los datos ya se muestra en la UI (§1.b); falta combinar fuentes.
- [x] 🟠 **Velocidad vertical ~197 veces mayor de la real** en la ficha (p. ej. "▼ 125.984 fpm" para un 737 que bajaba a 960 fpm): las fuentes ADS-B dan `baro_rate` en ft/min y la ficha lo convertía otra vez como si fuera m/s. Corregido (`EntityPopup.jsx`) y documentada la unidad en `opensky.js`; el CSV de Pro incluye ahora `vertical_rate_fpm`.
- [x] 🟢 **"Credibilidad" de alertas** (2026-12-04): el +10 por aviones cerca solo cuenta cazas, bombarderos, ISR/AEW, drones y cisternas en vuelo (misma lista que `militaryFilter.js`). Con los 189 aviones del momento: antes contaban todos, ahora 12 (los demás eran helicópteros, entrenadores y transportes).
- [ ] 🟢 Revisar cada trimestre los textos fijos de las páginas de conflicto ("mid-2026", "fourth year"…).

---

## 4. Bugs, fiabilidad y calidad de código

- [x] 🟠 Bloqueo del sondeo de aviones por la IA (§2.2).
- [x] 🟠 **Primeros tests del proyecto** (había 0): `cd backend && npm test` — 14 tests (reglas de datos + IA contra un Ollama falso). Añadidos al CI junto con la comprobación de sintaxis del script de briefings.
- [x] 🟢 Código muerto eliminado: `isInOpZone`/`OPERATIONAL_ZONES` en `server.js`, `MILITARY_QUERIES` y `fetchGDELTGeoEvents` en `newsService.js`, `batchedFetch` en `conflictService.js`, reglas de rango hex en `carrierAirWing.js`.
- [x] 🟠 **ESLint en el CI** (solo reglas de errores: `no-undef`, `jsx-no-undef`, `rules-of-hooks`…): 0 errores, 18 avisos menores (variables sin usar). `cd frontend && npm run lint`.
- [x] 🟢 Tests: 19 (lector RSS con XML roto/Atom/HTML, unicidad de IDs, recuento de zonas, además de los anteriores).
- [x] 🟠 **Los `ErrorBoundary` silenciosos escondían capas rotas.** Ahora una capa que falla muestra un aviso discreto ("Aircraft could not be displayed · Reload") y el error se envía a GA4 como evento `exception` — `ErrorBoundary.jsx`.
- [x] 🟢 Las analíticas devuelven 503 con `code` si falla la base de datos (antes `[]`), igual que `/api/history/*`; el panel ya distingue "sin datos" de "error".
- [x] 🟢 Más código muerto: `PricingModal.jsx`, handler `request_data` del servidor, `backend/tweet-test.mjs` (publicaba un tuit real al ejecutarlo), `scripts/archive/`, `hooks/useCesiumEntities.js` (sin uso), basemaps `sentinel`/`gibs` y su temporizador, imports sin usar. **ESLint: 0 errores y 0 avisos.**
- [x] 🟢 Documentos obsoletos (`STATUS`, `AUDIT`, `AUDIT_v2`, `REVIEW2`, `ROADMAP`) movidos a `docs/archive/`; README retitulado "LiveWar3D".
- [x] 🟢 **`dotenv` se cargaba después de los servicios** (`supabaseStore.js`, `stripeService.js` leen `process.env` al importarse): en local con `.env` quedaban desactivados. `import 'dotenv/config'` es ahora la primera línea de `server.js`.
- [x] 🔴 **Estelas congeladas**: al llegar a 40 puntos, la estela dejaba de añadir segmentos y de borrar los viejos (el recuento no cambiaba), así que se quedaba fija mientras el avión seguía. Corregido con el cambio de §5.

---

## 5. Rendimiento

(De la auditoría de noviembre; siguen abiertos, por impacto en móvil.)

- [x] 🔴 **Estelas: una entidad Cesium por segmento** (~19 000 con 500 aviones). Ahora todas las estelas son **una sola `Primitive`** (una polilínea por avión con color por vértice: degradado de altitud + desvanecimiento), una única llamada de dibujo. Se reconstruye en un worker solo cuando algún avión se ha movido, y la anterior sigue en pantalla hasta que la nueva está lista (sin parpadeo). Comprobado en local con datos reales — `AircraftLayer.jsx`.
- [ ] 🟠 `requestRenderMode = false` (60 fps aunque nada cambie). Necesario hoy para el movimiento suave de los iconos; se podría activar `requestRenderMode` y pedir render solo durante la interpolación.
- [x] 🟠 `preserveDrawingBuffer` desactivado: la captura y el vídeo SITREP leen el canvas dentro de `postRender`, que no lo necesita.
- [x] 🟠 `resolutionScale` máximo 1,5× en pantallas táctiles (2× en escritorio).
- [x] 🟠 Assets con hash (`/assets/*`): `Cache-Control: public, max-age=31536000, immutable` en `vercel.json`. 👤 Si Cloudflare tiene "Browser Cache TTL" fijado, ponerlo en "Respect existing headers".
- [ ] 🟢 `history_data` de varios MB en un solo mensaje.

---

## 6. Seguridad y privacidad

- [~] 🔴 Claves de Supabase (§0): protección del build hecha; rotación pendiente (👤).
- [x] 🔴 **Email de administrador en el bundle** (`VITE_ADMIN_EMAILS`). La marca de admin la decide ahora el backend (`ADMIN_EMAILS`) y llega como `isAdmin` en `/api/profile`, también si la tabla `profiles` falla. 👤 Ver §0.
- [x] 🔴 **Pro solo se comprobaba en el navegador.** Ahora lo comprueba el backend (`services/access.js`): el navegador envía el token de Supabase (`utils/authFetch.js`) y el servidor valida usuario y plan (caché de 1–5 min). Protegidos: cámaras, intel de IA de aviones, historial (salvo la estela de 6 h de la ficha, que sigue siendo gratis) y las 10 analíticas. La intel de IA ya no viaja en el broadcast de aviones. Sin token → 401 `AUTH_REQUIRED`; sin Pro → 403 `PRO_REQUIRED`. 4 tests nuevos (23 en total). 👤 Con la tabla `profiles` sin crear (§0), solo los `ADMIN_EMAILS` de Railway pasan la comprobación.
- [x] 🟠 **Timeline replay (Pro) llegaba a cualquiera por socket** (`request_history`). Ahora el cliente envía su token y el servidor comprueba el plan (`viewerFromToken`); sin Pro responde `history_denied`. Probado con un cliente socket.io contra el backend local: sin token, token falso o token con forma de objeto → denegado.
- [x] 🟠 El webhook de Stripe borra la caché del plan al cambiarlo (antes tardaba hasta 1 min en aplicarse en el servidor).
- [x] 🟠 **Un `node server.js` local podía publicar en X** con las claves de `backend/.env`. Ahora solo se publica en Railway (o con `ALLOW_TWEETS=1`); `/api/status` muestra `x: "on" | "disabled-local" | "no-keys"`.
- [ ] 🟠 Siguen llegando a todos por socket: el informe de IA (`ai_insight`, pestaña "AI brief" Pro) y todas las noticias y alertas (el plan gratis muestra 5 y 3). Recortarlo exige identificar el socket al conectar (token en el handshake) y emitir por salas `pro`/`free`.
- [x] 🟠 **Monetag sin consentimiento (UE)** (2026-12-04): el aviso de cookies pide ahora analítica y **publicidad** por separado ([consent.js](frontend/src/utils/consent.js), versión 2: quien aceptó el aviso antiguo, que no mencionaba anuncios, lo ve una vez más). Monetag solo se carga con permiso, también en las páginas estáticas, que lo cargaban directamente: ahora usan [public/consent.js](frontend/public/consent.js) con el mismo registro, así se pregunta una sola vez en todo el sitio. "Change my cookie choice" en la política de cookies (app y `/privacy.html`). La **política de privacidad** decía "no usamos redes de publicidad", "no hace falta cuenta" y "no tenemos base de datos": reescrita con lo que hay (cuentas, Stripe, GA4, Monetag, reCAPTCHA, proveedores). ⚠️ Menos impresiones: quien elija "Essential only" no ve anuncios. 👤 Revisar el texto legal.
- [x] 🟠 **CORS** aceptaba cualquier `*.vercel.app` / `*.railway.app` / `*.onrender.com`. Ahora: `livewar3d.com` (con y sin `www`), las previews de este proyecto en Vercel y `localhost`.
- [ ] 🟠 reCAPTCHA no protege el registro (usar el captcha nativo de Supabase Auth).

---

## 7. Negocio y monetización

### Diagnóstico

- Ingresos: anuncios Monetag (In-Page Push) + Pro a 9,99 $/mes. **Con la tabla `profiles` sin crear, el embudo de pago está roto** (§0).
- El plan gratuito ya da lo principal; el valor del Pro (historial, analíticas, IA) depende de la base de datos que ahora no existe.
- Primer contacto: overlay de carga, cookies y anuncio a los 3 s.

### Clientes que pagaban sin Pro (2026-12-01)

- [x] 🔴 **Clientes de pago podían verse como gratuitos.** El plan solo se guarda en `profiles` vía el webhook de Stripe: mientras la tabla no existía en producción (hasta hoy) los webhooks fallaron, y quien se registró en el proyecto de Supabase anterior no tiene cuenta en el nuevo. Con la comprobación de Pro en el servidor, esos clientes perdían el acceso. Ahora Stripe es la fuente de verdad cuando falta el perfil: al iniciar sesión (y en cualquier petición Pro, como mucho cada 10 min) el servidor busca una suscripción pagada con el **email verificado** del usuario, restaura el perfil y re-enlaza la suscripción a la cuenta nueva para que los próximos webhooks (renovación, baja) lleguen bien ([access.js](backend/services/access.js)). El checkout ya no abre una segunda suscripción a quien ya paga (409 `ALREADY_SUBSCRIBED`).
- [x] 🟠 Informe de administración: suscripciones pagadas frente a cuentas (con Pro / sin Pro / sin cuenta) — ahora en la pestaña **Subscribers** de `/admin` (ver abajo).
- [x] 🟢 El modal de precios decía "Billed $79.92/year" y Stripe cobra 79,99 $; GA4 también recibía 79,92.
- [ ] 🔴👤 Abrir `/admin` → Subscribers con la cuenta admin; a quien salga **sin cuenta**, escribirle para que se registre de nuevo con el mismo email (Pro se restaura solo al entrar). Comprobar en Supabase → Authentication que **"Confirm email" está activado** (la restauración por email depende de ello).

### Panel de administración y página /pro (2026-12-03)

- [x] 🟠 **Panel `/admin`** (solo carga en esa ruta; fuera de Google y de GA4). Cada llamada la comprueba el servidor: email en `ADMIN_EMAILS` **y verificado** ([routes/admin.js](backend/routes/admin.js)). Pestañas:
  - **Overview:** ingreso mensual recurrente (precio de lista, anual ÷ 12), suscripciones de pago, cobrado en 30 días y 12 meses (facturas de Stripe menos devoluciones), cuentas, Pro (pagando / dado a mano), altas por semana, suscriptores del newsletter, renovaciones de los próximos 30 días, avisos de pagos fallidos y bajas programadas.
  - **Users:** búsqueda y filtros; dar Pro a mano (30 días, 90 días, 1 año o sin fin) o quitarlo; reenviar el email de confirmación. Quien paga por Stripe no se toca desde aquí.
  - **Finance:** lo que llega al saldo de Stripe (cargos, comisiones de Stripe, devoluciones, disputas, neto) por día, semana o mes, en 30 días / 90 días / 12 meses / todo; medias por día, semana y mes, pago medio, % de comisión, MRR e ingreso por suscriptor; suscripciones de pago al final de cada periodo, altas y bajas; tabla por periodo. Se calcula con las *balance transactions* (moneda de liquidación: si Stripe paga en EUR, se ve en EUR; los pagos al banco no cuentan como ingreso).
  - **Subscriptions:** todas las suscripciones de Stripe con filtros Pagando / Terminan / Terminadas / Todas: plan, estado, fecha de alta, próxima renovación o fin, total pagado (facturas de esa suscripción) y si la cuenta tiene Pro.
  - **Traffic:** Google Analytics 4 leído por el servidor (GA4 Data API con una cuenta de servicio, sin SDK): personas en la web ahora, visitantes, visitas, % de visitas con interacción, visitantes por día con media, embudo visita → cuenta → precios → checkout → pago, páginas más vistas, canales y países. Quien rechaza cookies no se cuenta.
  - **System:** `/api/status` legible (fuentes, IA, cámaras, AIS, X), qué claves tiene el servidor (nunca su valor), commit desplegado, memoria.
  - **Announcements:** banner en el mapa (texto, enlace, estilo, a quién se muestra) y publicar en X la alerta crítica más reciente.
- [x] 🟠 Pro caduca con `plan_expires_at` (+3 días de margen): sirve para el Pro dado a mano y, si un webhook de renovación se pierde, el servidor vuelve a preguntar a Stripe en vez de dejar Pro para siempre ([plan.js](backend/services/plan.js)).
- [x] 🟠 **Página `/pro`** ([pro.html](frontend/public/pro.html)): qué añade Pro, capturas reales, tabla gratis/Pro, precios, preguntas frecuentes y datos estructurados (Product + FAQ). Los botones abren el modal de pago con el plan elegido (`/?upgrade=annual|monthly`; GA4 `open_pricing` con `source: pro_page`). Enlazada desde la navegación de las páginas estáticas y en el sitemap.
- [ ] 🟠👤 Ejecutar [backend/migrations/007_app_settings.sql](backend/migrations/007_app_settings.sql) en el SQL Editor de Supabase. Sin ella el banner funciona, pero se pierde en cada despliegue.
- [x] 🟢 **Enlaces de los posts de X** (2026-12-04): el post genérico lleva a `/pro`; los de alertas abren **el mapa sobre el lugar de la noticia** (`?fly=lat,lon,900000`), que es lo que busca quien pulsa una alerta. Todos con `utm_source=x` para verlos en la pestaña Traffic. El texto se recortaba a 280 caracteres reales y podía cortar el enlace: ahora cuenta cada enlace como 23 (t.co) y acorta solo el titular.
- [ ] 🟠👤 **Analítica de Google en /admin** (pestaña Traffic): 1) Google Cloud → activar *Google Analytics Data API*; 2) IAM → cuentas de servicio → crear una → Claves → JSON; 3) GA4 → Administrar → Gestión de acceso a la propiedad → añadir el email de la cuenta de servicio como **Lector**; 4) GA4 → Detalles de la propiedad → copiar el **ID de propiedad** numérico; 5) Railway → variables `GA4_PROPERTY_ID` y `GA4_SERVICE_ACCOUNT_JSON` (el JSON entero o en base64) → redeploy. Hasta entonces la pestaña muestra estos pasos.
- [x] 🟠 **Canal de YouTube propio** ([@LiveWar3DNews](https://www.youtube.com/@LiveWar3DNews), id `UC8yy4C12UOxf2vVkfBKpopA`): el servidor mira cada 5 min si está en directo (`/api/live-channel`). En directo, la barra inferior muestra **LIVE now · LiveWar3D News** (también en móvil) y abre el directo dentro del mapa **para todos** (no es Pro); si no, un enlace al canal. Enlaces también en about, `/pro` y `sameAs` del JSON-LD. Evento GA4 `watch_live`.
- [x] 🟢 Fase 2 (newsletter): envío con Resend, doble confirmación, enlace de baja y envío desde el panel (2026-12-07, ver abajo). Falta: resumen semanal automático desde los briefings.
- [x] 🟠 **`/admin` en móvil y más información** (2026-12-05). Antes, en un móvil la página no hacía scroll (el `overflow:hidden` del globo en `index.html`) y los gráficos se salían 220 px por la derecha (anchura fija inicial de 560 px).
  - **Móvil:** cabecera fija con las pestañas en una fila que se desliza; las tablas pasan a tarjetas compactas (título y cifra principal, el resto en una línea); botones y selectores táctiles; los gráficos miden su caja antes de dibujarse. Sin desbordamiento en ninguna pestaña a 390 px.
  - **Overview:** lista "Needs attention" (pagos fallidos, clientes que pagan sin cuenta o sin Pro, Pro a mano que caduca en 7 días, bajas programadas, cuentas sin confirmar) con enlace a la pestaña. Las cifras llevan su variación: MRR y suscripciones frente a hace 30 días, cobrado frente a los 30 días anteriores, altas frente a la semana anterior. Nuevas: % de bajas en 30 días, ingreso por suscriptor y % de cuentas que pagan. Además, gráfico del MRR a fin de cada mes (a precios de hoy), "Latest activity" (altas, suscripciones, renovaciones, bajas, devoluciones; el primer pago va dentro de su suscripción) y el total esperado de las renovaciones. Calculado en [adminStats.js](backend/services/adminStats.js) (`attentionItems`, `activityFeed`, `mrrByMonth`), con 3 tests nuevos.
  - **Gráficos** ([charts.jsx](frontend/src/admin/charts.jsx)): niveles (MRR, suscripciones de pago, visitantes por día) en línea con área desde cero y el último valor marcado; importes por periodo en barras sin los meses vacíos del principio; en Finance, un solo gráfico "Started and ended" (altas hacia arriba, bajas hacia abajo, con leyenda) en lugar de 3 casi vacíos. Tooltip con ratón, dedo (arrastrar) y teclado (flechas) y vista de tabla en todos. En Traffic, el embudo, los canales, las páginas y los países son listas con barra. Colores validados (daltonismo y contraste) sobre el fondo del panel.
- [x] 🟠 **Modal de compra de Pro en móvil:** salía primero el plan gratis (16 filas, casi todas "—") y el botón de pagar quedaba a ~1.300 px, dos pantallas más abajo. Ahora en móvil va primero Pro con el botón bajo el precio (visible sin desplazarse, también a 360×640) y el plan gratis en tres líneas; en escritorio no cambia. La página `/pro` ya se veía bien en móvil (comprobado: nada se sale y no hay texto de menos de 12 px).

### Panel de administración ampliado (2026-12-07)

- [x] 🟠 **Total facturado**: en Overview ("Total billed", facturas pagadas desde la primera) y arriba en Finance ("All time": facturado, cobrado al saldo, neto y comisiones + devoluciones).
- [x] 🟠 **Secciones agrupadas** en una barra lateral (en móvil, la fila que se desliza): Overview · Money (Finance, Accounting, Projections, Subscriptions) · Audience (Users, Analytics, Traffic) · Messages (Email users, Newsletter, Feedback, Announcements) · Server (System).
  - **Finance:** periodos 7 días, 30 días, 3 meses, 6 meses, 1 año y todo; por día, semana o mes; cifra a ver (neto, cobrado, pagos, comisiones); cada cifra comparada con el periodo anterior de la misma duración; total acumulado; tabla y CSV.
  - **Accounting:** ingresos (saldo de Stripe), gastos y beneficio por mes, trimestre o año (últimos 12 meses o un año natural); **gastos** con alta/edición/borrado, únicos o recurrentes (mensual/anual, con fecha de fin); gastos por categoría; facturas del periodo con PDF (25 y "Show all"); CSV de pérdidas y ganancias, facturas, gastos y movimientos de Stripe para el gestor. ([accounting.js](backend/services/accounting.js))
  - **Projections:** MRR y suscripciones a 3, 6, 12 o 24 meses desde las cifras de hoy (altas al mes, % de bajas, comisión de Stripe, gastos) en tres escenarios (prudente, esperado, fuerte); todo editable; cuándo se cubren los costes, cuándo se llega a un MRR objetivo, techo de suscripciones, renovaciones ya programadas y CSV. ([projection.js](frontend/src/admin/projection.js))
  - **Analytics:** altas por día/semana/mes, % que confirma el email, actividad (24 h, 7 y 30 días, nunca), conversión a pago y tiempo hasta pagar, bajas por mes, vida media y valor por cliente, origen (email/Google), mezcla de planes y cohortes por mes de alta. ([accountAnalytics.js](backend/services/accountAnalytics.js))
  - **Email users:** escribir a cuentas por segmento (verificadas, gratis, Pro, pagando, Pro a mano, nuevas 30 días, inactivas 30 días, sin confirmar, direcciones concretas) o a una sola desde Users; vista previa, prueba a tu email, recuento antes de enviar, envío en segundo plano con progreso e historial. Lotes de 100 con reintento; siempre con enlace de baja y cabecera de baja en un clic (Gmail/Outlook); quien se da de baja no vuelve a recibir anuncios. ([mailer.js](backend/services/mailer.js), [outreach.js](backend/services/outreach.js), [messaging.js](backend/routes/messaging.js))
  - **Newsletter:** suscritos, pendientes y bajas, crecimiento semanal, lista con búsqueda (dar de baja/borrar), envío de números e historial. Las altas nuevas confirman por email (doble opt-in) cuando el envío está configurado.
  - **Feedback:** botón **Feedback** en el mapa (escritorio: barra inferior; móvil: menú; también en el menú de usuario): tipo (bug, idea, elogio, otro), mensaje, nota 1–5 y email opcionales. En el panel: estados (nuevo, en curso, hecho, archivado), nota privada, responder por email, por semana y por estrellas.
- [x] 🟢 14 tests nuevos en [admin-tools.test.mjs](backend/test/admin-tools.test.mjs) (78 en total).
- [ ] 🔴👤 Ejecutar [backend/migrations/008_admin_tools.sql](backend/migrations/008_admin_tools.sql) en el SQL Editor de Supabase (tablas de campañas, bajas, feedback y gastos; estado del newsletter). Sin ella, esas secciones lo avisan y el newsletter sigue como antes.
- [ ] 🟠👤 **Envío de emails**: cuenta en [Resend](https://resend.com) → añadir el dominio `livewar3d.com` y crear en Cloudflare los registros DNS que indica → crear una API key → Railway: `RESEND_API_KEY`, `EMAIL_FROM` (p. ej. `LiveWar3D <news@livewar3d.com>`), opcional `EMAIL_REPLY_TO`, y `PUBLIC_BACKEND_URL` (URL pública del backend, para los enlaces de confirmar/darse de baja) → redeploy. Hasta entonces la pestaña muestra estos pasos y no se envía nada.

### Propuestas (por impacto/esfuerzo)

- [ ] 🔴👤 **Arreglar el embudo** (§0) y hacer una compra de prueba en modo test de Stripe de principio a fin.
- [~] 🟠 **Alertas para Pro** ("avísame si un bombardero entra en el Báltico"). **Hecho:** zonas vigiladas con aviso en pantalla y notificación del navegador (funcionan con la web abierta). **Falta:** que lleguen con la web cerrada (email / Telegram / Web Push desde el backend), para lo que hace falta la base de datos (guardar las zonas de cada usuario).
- [x] 🟠 SITREP exportable (Markdown) y exportación CSV de aviones y barcos para Pro.
- [ ] 🟠 **Briefing diario por email para Pro** con Ollama (coste marginal cero; el contenido ya se genera).
- [ ] 🟠 Plan anual destacado y precios regionales (PPP).
- [ ] 🟠 Plan "Newsroom" (29–49 $/mes) para medios: exportación CSV, widget sin marca, uso comercial de capturas.
- [ ] 🟢 Donaciones (Ko-fi / GitHub Sponsors).
- [ ] 🟢 Retrasar el anuncio hasta la primera interacción y no mostrarlo en la primera visita.
- [x] 🟢 **Eventos de GA4 del embudo** (`utils/track.js`): `select_content` (ficha abierta, con tipo), `open_pricing`, `upgrade_login_required`, `begin_checkout` (plan y valor), `purchase` (con el `session_id` de Stripe como `transaction_id`, para no contar dos veces una recarga), `checkout_cancel`, `sign_up`, `login` (email/Google), `share`, `export_csv`, `sitrep_capture`, `open_analytics`. Falta: visitas a `/briefings/` (páginas estáticas). 👤 En GA4 → Admin → Events, marcar `purchase`, `begin_checkout` y `sign_up` como conversiones clave.
- [x] 🟢 La tabla de precios no anunciaba las funciones Pro nuevas: añadidas "Watch zones with live alerts" y "CSV export".

---

## 8. Cómo comprobar los cambios

```bash
cd backend && npm test                                   # 58 tests
cd frontend && npm run lint                              # ESLint (0 errores, 0 avisos)
cd frontend && npm run build                             # compila (falla si la clave de Supabase es secreta)
node scripts/generate-briefings.mjs --dry-run            # briefing con Ollama, sin escribir
```
Tras desplegar:
- `curl -I https://livewar3d.com/no-existe` → 404; `/briefings/` → 200.
- `curl https://<backend>/api/status` → `ai.providers`, `database: "ok"` (tras el SQL).
- Logs de Railway: `[GDELT-NEWS] Got N raw articles`, `[Alerts] … AI-reviewed:N`, ausencia de `[GDELT] 429`.
- En la app: un avión cualquiera ya no muestra "CARRIER" salvo que realmente haya un portaaviones con AIS cerca.
- Pro en servidor: `curl https://<backend>/api/cameras` → 401 `AUTH_REQUIRED`; `/api/history/trail/<id>` → 200 (gratis, 6 h). Con la cuenta admin, el panel de historial y las cámaras deben seguir funcionando (requiere `ADMIN_EMAILS` en Railway).
- `curl -I https://livewar3d.com/assets/<archivo>.js` → `cache-control: public, max-age=31536000, immutable`.

---

## 9. Registro de cambios

> Rama `mejoras-ia-seo-datos`, fusionada en `main` y desplegada el 2026-12-01 (ver "Estado en producción").

| Fecha | Cambio | Archivos |
|-------|--------|----------|
| 2026-12-07 | Capa "Military strength": gasto, personal, equipo y cabezas nucleares de 44 países, con fuentes | `scripts/build-military-strength.mjs`, `frontend/public/data/military-strength.json`, `frontend/src/components/{CountryForcesLayer,EntityPopup,FilterPanel}.jsx`, `frontend/src/utils/militaryStrength.js`, `frontend/src/App.jsx`, `backend/test/military-strength.test.mjs` |
| 2026-12-07 | Admin: total facturado, Finance 7d–1 año con comparación, Accounting (gastos, P&L, facturas, CSV), Projections (escenarios editables), Analytics (cohortes, conversión, bajas), emails a usuarios y newsletter con Resend (doble opt-in, bajas firmadas), Feedback desde el mapa | `backend/services/{accounting,accountAnalytics,mailer,outreach,supabaseStore,adminStats,stripeService}.js`, `backend/routes/{admin,messaging}.js`, `backend/migrations/008_admin_tools.sql`, `backend/test/admin-tools.test.mjs`, `frontend/src/admin/*`, `frontend/src/components/{FeedbackModal,NewsletterModal,CoordinateHUD,FilterPanel,UserMenu,SearchBar}.jsx`, `frontend/src/App.jsx` |
| 2026-12-04 | Barcos sin agrupar: icono propio para cada buque, nombres que no se pisan, clic repetido en buques amontonados abre el siguiente; severidad de alertas (defensa ≠ conflicto); consentimiento de cookies con publicidad (Monetag solo con permiso, también en páginas estáticas) y política de privacidad al día; posts de X al mapa del suceso | `frontend/src/components/{ShipLayer,Globe3D,CookieBanner,AdBanner,LegalModal,PromoModal}.jsx`, `frontend/src/utils/consent.js`, `frontend/public/{consent.js,privacy.html,pro.html}`, páginas estáticas, `scripts/generate-briefings.mjs`, `backend/services/{aiDanger,twitterService}.js`, tests |
| 2026-12-03 | Admin: Finance (día/semana/mes, medias), Subscriptions (activas/terminadas, total pagado), Traffic (GA4 Data API); barcos: rutas con hora del servidor, cortes por hueco/salto, antigüedad visible; canal de YouTube propio con botón LIVE | `backend/services/{ga4,shipTracks,cameraService,adminStats,stripeService,vesselFinder}.js`, `backend/routes/admin.js`, `backend/test/{finance,ship-tracks}.test.mjs`, `frontend/src/admin/{FinanceTab,TrafficTab,SubscribersTab,BarChart,periods}.*`, `frontend/src/components/{ShipLayer,Globe3D,CoordinateHUD}.jsx`, `frontend/src/hooks/useOwnChannel.js` |
| 2026-12-03 | Panel `/admin` (ingresos, usuarios, suscriptores, sistema, banner y X), Pro con caducidad, página `/pro` | `backend/routes/admin.js`, `backend/services/{plan,adminStats,siteBanner,access,stripeService,supabaseStore}.js`, `backend/migrations/007_app_settings.sql`, `backend/test/admin.test.mjs`, `frontend/src/admin/*`, `frontend/src/components/SiteBanner.jsx`, `frontend/public/pro.html`, `vercel.json` |
| 2026-12-01 | Barcos solo de AIS real (aisstream global + Noruega/Finlandia; catálogo inventado eliminado) y amarrados juntos sin pisarse; cámaras: 27 emisiones comprobadas + revisión cada 30 min; timeline compacto por HTTP (altitud, tipo y país en la reproducción); zonas con geografía real; 18 fuentes nuevas y tipo de fuente | `backend/services/{aisLive,mmsiCountry,vesselFinder,carrierAirWing,cameraService,positionTracker,newsService}.js`, `server.js`, `backend/scripts/check-cameras.mjs`, `backend/test/ships-cameras-timeline.test.mjs`, `CameraModal.jsx`, `CameraLayer.jsx`, `DangerZoneLayer.jsx`, `ShipLayer.jsx`, `Globe3D.jsx`, `TimelinePanel.jsx`, `useTimeline.js`, `SourceKind.jsx`, `public/data/danger-zones.json` |
| 2026-12-01 | Analíticas rediseñadas con aviones únicos (no posiciones); país por bloque ICAO (mapa, filtros y analíticas); rol Trainer, helicópteros y transportes bien clasificados; 73 nombres de tipo; OTAN completa; trail dibujado en el globo | `HistoryPanel.jsx`, `utils/icaoCountry.js`, `utils/militaryFilter.js`, `AlertPanel.jsx`, `backend/services/{icaoCountry,analyticsSummary,supabaseStore}.js`, `server.js`, `migrations/006_analytics_v2.sql`, `backend/test/analytics.test.mjs` |
| 2026-12-01 | Tras crear la base de datos: RLS comprobada; texto ≥ 11 px; velocidad vertical corregida; eventos GA4 del embudo; timeline Pro comprobado en el socket; caché de plan limpiada por el webhook; X solo publica desde Railway | `utils/track.js`, `App.jsx`, `PromoModal.jsx`, `AuthModal.jsx`, `EntityPopup.jsx`, `useTimeline.js`, `authFetch.js`, `services/access.js`, `services/twitterService.js`, `server.js`, `backend/test/*` |
| 2026-12-01 | Auditoría (3.ª tanda): Pro comprobado en el servidor, CORS cerrado, `dotenv` primero, estelas en una sola Primitive (y ya no se congelan), indicador de antigüedad de datos, avisos de capa rota + GA, zoom permitido, `preserveDrawingBuffer` off, 1,5× en móvil, caché inmutable de `/assets`, código muerto y docs archivados | `backend/services/access.js`, `backend/server.js`, `backend/test/access.test.mjs`, `frontend/src/utils/authFetch.js`, `AircraftLayer.jsx`, `FilterPanel.jsx`, `ErrorBoundary.jsx`, `Globe3D.jsx`, `index.css`, `index.html`, `vercel.json`, `docs/archive/` |
| 2026-12-01 | Fuentes de noticias: RSS directo, feeds revisados, Asia-Pacífico, IDs por hash | `newsService.js`, `rssParser.js`, `textUtils.js`, `gdeltClient.js`, `server.js` |
| 2026-12-01 | Enlaces directos `?aircraft=`/`?ship=` y botón SHARE; ESLint en CI | `frontend/src/App.jsx`, `EntityPopup.jsx`, `frontend/eslint.config.js`, `ci.yml` |
| 2026-12-01 | Zonas: nombres neutros + recuento de noticias 72 h; re-geolocalización al arrancar | `aiDanger.js`, `newsService.js`, `server.js`, `DangerZoneLayer.jsx` |
| 2026-12-01 | Documento creado tras revisar código + producción | `PLAN_MEJORAS.md` |
| 2026-12-01 | Capa de IA multi-proveedor (Ollama → Gemini → reglas), revisión de titulares con IA, intel de aviones en segundo plano | `backend/services/llm.js`, `newsClassifier.js`, `aiDanger.js`, `aiAircraftIntel.js`, `server.js`, `.env.example` |
| 2026-12-01 | Calidad de datos: dedup por historia, geocodificación por palabra completa, severidad, carrier ops, GDELT con cola, `daily_stats` máximo, callsign `UNKNOWN` | `textUtils.js`, `gdeltClient.js`, `newsService.js`, `conflictService.js`, `carrierAirWing.js`, `supabaseStore.js`, `diskCache.js`, `frontend/src/components/newsGeocoder.js` |
| 2026-12-01 | SEO: briefings diarios, 404 real, service worker, meta, textos veraces, sitemap | `scripts/generate-briefings.mjs`, `frontend/public/**`, `frontend/index.html`, `vercel.json`, `frontend/vite.config.js`, `frontend/src/App.jsx` |
| 2026-12-01 | Seguridad: build bloquea claves secretas de Supabase; admin decidido en servidor | `frontend/vite.config.js`, `frontend/src/hooks/useSubscription.js`, `backend/server.js` |
| 2026-12-01 | Tests (14) y CI | `backend/test/*`, `backend/package.json`, `.github/workflows/ci.yml` |
