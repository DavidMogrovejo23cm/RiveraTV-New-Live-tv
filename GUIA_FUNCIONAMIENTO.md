# Guía de Funcionamiento e Instalación — Rivera TV (`RiveraTV-New-Live-tv`)

Este documento explica **cómo funciona internamente** el proyecto, **por qué está construido así** para televisores Hisense/Riviera antiguos y **qué pasos exactos debes seguir** para ponerlo a funcionar tanto en tu red local como en **Vercel**.

---

## 1. Hardware objetivo y limitaciones que resuelve

Diseñado y probado sobre:

| Característica | Valor real verificado |
|---|---|
| Televisor | Riviera `RLED-DSG32HIK5600` |
| Firmware | `V0000.01.00A.I0602` |
| Plataforma / SoC | Hisense MT5658 (ARMv7, Linux embebido) |
| Sistema UI | VIDAA Lite U2 (no es Android TV; no admite APK) |
| Motor Web | Opera/OMI 4.9 sobre **Chromium 53** (2016) |
| Resolución | **1280 × 720** |

### Por qué una web normal no sirve en este TV
1. **CSS/JS modernos se rompen en Chromium 53:** no soporta `CSS Grid`, `flex gap`, `@layer`, `async/await`, `?.`, ni módulos ES. Por eso todo el frontend (`index.html`, `style.css`, `app.js`) está escrito en **JavaScript ES5 estricto y CSS clásico**.
2. **YouTube web moderno no carga en Chromium 53:** nuestro backend en `/api/*` actúa de puente entre YouTube y el televisor.
3. **Los streams de YouTube son DASH fMP4 (`ftypdash`):** vídeo y audio vienen separados. Nuestro reproductor usa **`MediaSource` (MSE)** (nativo de Chromium 53) para unir vídeo H.264 + audio AAC en un solo `<video>` y lee el índice binario **`sidx`** del MP4 para posicionar la barra de avance.
4. **Límite de 4.5 MB en Vercel:** el proxy `/api/proxy.js` sirve rangos `HTTP 206 Partial Content` acotados a bloques de máximo **1.5 MB**, para funcionar igual en Vercel y en local.

---

## 2. Arquitectura del proyecto

```text
proyecto dev tv/
├── index.html             # Interfaz TV 1280x720 (YouTube TV rojo y negro)
├── style.css              # Estilos 100% compatibles con Chromium 53
├── app.js                 # Lógica ES5: control remoto, teclado virtual, MSE + sidx, SponsorBlock
├── remote.html            # Buscador y control remoto para abrir desde el celular
├── server.js              # Servidor local Node.js (sin dependencias externas)
├── vercel.json            # Configuración de despliegue para Vercel
├── package.json           # Metadatos (0 dependencias npm)
└── api/
    ├── _lib.js            # Búsqueda YouTube, resolución Innertube (IOS/ANDROID) y SponsorBlock
    ├── _pot.js            # Sesión YouTube + WebPO Token (BotGuard) para reproducción completa sin corte a 1 min
    ├── hls.js             # Proxy seguro HLS (.m3u8 / .ts) en 720p/480p/360p H.264 + AAC
    ├── search.js          # GET /api/search?q=...&cat=...
    ├── suggest.js         # GET /api/suggest?q=... (autocompletado en vivo)
    ├── related.js         # GET /api/related?v=VIDEO_ID (videos recomendados)
    ├── stream.js          # GET /api/stream?v=VIDEO_ID&q=720
    ├── proxy.js           # GET /api/proxy?v=...&kind=video|audio&start=...&end=... (HTTP 206)
    ├── sponsorblock.js    # GET /api/sponsorblock?v=VIDEO_ID
    └── remote.js          # GET/POST /api/remote (cola de comandos desde /remote.html)
```

---

## 3. Cómo hacerlo funcionar paso a paso

### Opción A: Desplegar en Vercel (sin dejar tu PC encendida)

1. Entra a [https://vercel.com/new](https://vercel.com/new) e inicia sesión con GitHub.
2. Selecciona el repositorio **`RiveraTV-New-Live-tv`**.
3. En la configuración del proyecto deja:
   - **Framework Preset:** `Other`
   - **Build Command:** *(vacío)*
   - **Output Directory:** *(vacío)*
4. Haz clic en **Deploy**. En pocos segundos tendrás tu URL pública, por ejemplo:
   ```text
   https://rivera-tv-new-live-tv.vercel.app
   ```
5. Registra esa URL en tu televisor (ver **Sección 4**).

> **Nota técnica importante sobre Vercel:** YouTube a veces aplica restricciones anti-bot a IPs de centros de datos (como AWS/Vercel) o corta streams pasados ~60–90 s cuando no hay PoToken. Además, las funciones serverless tienen límite de ancho de banda mensual en plan gratuito. Si un vídeo falla en Vercel, usa la **Opción B (servidor local)**.

---

### Opción B: Ejecutar en red local desde CachyOS (sin límites de Vercel)

#### 1. Requisitos
- **Node.js 20 o superior** (en CachyOS ya funciona con `node -v`).
- No requiere `npm install` (cero dependencias).

#### 2. Permitir el puerto `8000` en el firewall UFW (solo al televisor)
Ejecuta una sola vez en Fish (ajusta las IPs si cambian en tu router):
```fish
sudo ufw allow in on wlan0 from 192.168.18.250 to 192.168.18.95 port 8000 proto tcp
```
*(Si también quieres abrir `/remote.html` desde tu celular en la misma Wi-Fi, permite tu subred local: `sudo ufw allow in on wlan0 from 192.168.18.0/24 to any port 8000 proto tcp`).*

#### 3. Instalar dependencias y arrancar el servidor (Fish)
```fish
cd "/home/dagumo/proyecto dev tv"
npm install
node server.js
```
Verás en consola:
```text
Dev TV corriendo en http://0.0.0.0:8000/
Control movil:      http://192.168.18.95:8000/remote.html
```

#### 4. (Opcional) Generar `test.mp4` local para diagnóstico
Si quieres probar el botón **Probar video local (`/test.mp4`)** dentro de **Ajustes**:
```fish
ffmpeg -y -f lavfi -i testsrc2=size=1280x720:rate=30:duration=15 -f lavfi -i sine=frequency=440:sample_rate=48000:duration=15 -c:v libx264 -profile:v baseline -level 3.1 -pix_fmt yuv420p -b:v 1500k -c:a aac -b:a 128k -ac 2 -movflags +faststart test.mp4
```

---

## 4. Cómo instalar la app en el televisor Riviera (`hisense://debug`)

Tu televisor permite registrar apps web a pantalla completa sin root ni modificar firmware:

1. Abre **TV Browser** en el televisor Riviera.
2. Escribe en la barra de direcciones:
   ```text
   hisense://debug
   ```
3. En el formulario **Installed Apps**, rellena:
   - **App Name:** `Riviera TV` (o `Dev TV`)
   - **Thumbnail / IconSmall / IconLarge:** puedes dejarlos vacíos
   - **App Url:**
     - Para Vercel: `https://tu-proyecto.vercel.app`
     - Para servidor local: `http://192.168.18.95:8000`
4. Pulsa **INSTALL**.
5. Sal del navegador y abre **Aplicaciones** en el menú principal del televisor: aparecerá **Riviera TV** a pantalla completa y controlable con el mando.

---

## 5. Controles del mando a distancia

### En los menús (Inicio, Buscar, Favoritos, Historial, Ajustes)
- **Izquierda** (desde la primera columna): vuelve a la barra lateral izquierda.
- **Arriba / Abajo** en la barra lateral: cambia de sección.
- **Derecha / OK**: entra al contenido de la sección y selecciona un vídeo o tecla.
- **Volver (Back / Exit)**: regresa a la barra lateral.

### Dentro del reproductor de vídeo
- El HUD desaparece automáticamente a los **2.2 segundos** para ver el vídeo limpio.
- **OK** (con HUD oculto): pausa / reanuda directamente.
- **Izquierda / Derecha**: abre la barra roja de avance y desplaza el cursor con aceleración progresiva (`10 s → 30 s → 1 min → 2 min`). Pulsa **OK** para saltar al punto elegido.
- **Arriba** (con HUD visible en la barra): oculta el HUD al instante.
- **Abajo** (con HUD visible): baja a los botones rápidos (**Pausar**, **Favorito**, **Calidad 720p/480p/360p**, **SponsorBlock ON/OFF**, **Salir**) y si vuelves a pulsar **Abajo** despliega la fila de **Videos recomendados** (Izq/Der para elegir, **OK** para reproducir al instante).
- **En el buscador:** mientras escribes en el teclado virtual aparecen **palabras sugeridas de autocompletado** arriba del teclado; pulsa **Arriba** desde la primera fila del teclado para elegir una sugerencia con **OK**.
- **Volver**: cancela el desplazamiento de la barra, o sale del vídeo.

### Desde tu celular (`/remote.html`)
Abre `http://192.168.18.95:8000/remote.html` (o `https://tu-proyecto.vercel.app/remote.html`) en tu teléfono para escribir búsquedas rápido y tocar **"Ver en TV"**, o controlar Play/Pausa y saltos de ±10 s.

---

## 6. Seguridad y notas importantes
- **100 % reversible:** no modifica archivos del firmware ni requiere root. Para quitar la app del TV, bórrala desde `hisense://debug`.
- **No expongas el puerto `9223` ni `9224` del televisor a Internet:** son puertos DevTools internos del TV y deben quedar solo en tu red doméstica.
- **Reproducción completa sin corte al minuto 1:** El proyecto genera automáticamente un **WebPO Token (BotGuard)** mediante `bgutils-js` + `youtubei.js` (cacheado 90 min) y reproduce en **HLS HD (`720p/480p/360p` vía `hls.js` v0.14.17 compatible con Chromium 53)** con respaldo automático a **MP4 directo (`360p` HTTP 206)**, permitiendo ver vídeos largos completos y saltar a cualquier minuto con la barra de avance.
