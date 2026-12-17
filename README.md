# RiveraTV-New-Live-tv

Cliente web de **YouTube estilo YouTube TV / SmartTube** (tema rojo y negro, sin anuncios y con SponsorBlock) diseñado específicamente para **Smart TV Riviera `RLED-DSG32HIK5600`** con **Hisense VIDAA Lite U2 (MT5658 / Opera OMI 4.9 / Chromium 53)** en resolución **1280×720**.

Sin dependencias externas (`0` paquetes `npm`): corre igual en **Vercel** y en **servidor local con Node.js**.

👉 Lee la guía paso a paso completa en **[GUIA_FUNCIONAMIENTO.md](GUIA_FUNCIONAMIENTO.md)**.

## Inicio rápido

### 1. En local (CachyOS / Linux con Fish)
```fish
cd "/home/dagumo/proyecto dev tv"
npm install
node server.js
```
- Televisor: `http://192.168.18.95:8000`
- Control/buscador desde el celular: `http://192.168.18.95:8000/remote.html`

### 2. En Vercel (sin dejar la PC encendida)
1. Importa este repositorio en [Vercel](https://vercel.com/new) con **Framework Preset: Other** (sin comando de build y sin Output Directory).
2. Copia tu URL `https://tu-proyecto.vercel.app`.
3. Regístrala en el televisor abriendo `hisense://debug` desde **TV Browser**.

## Características principales
- Interfaz **YouTube TV rojo y negro** en **1280×720**, escrita en **JavaScript ES5 puro + CSS compatible con Chromium 53**.
- **Búsqueda en vivo de YouTube** + categorías (*Para ti, Música, Gaming, Ciencia, Deportes*).
- **Reproductor MSE (`MediaSource`)** con vídeo H.264 (`720p/480p/360p`) + audio AAC en una sola pantalla.
- **Barra de avance interactiva (scrubber)** con aceleración progresiva (`10 s → 30 s → 1 min → 2 min`) y parser binario `sidx`.
- **HUD auto-ocultable rápido** (`2.2 s`) que desaparece por completo sobre el vídeo.
- **SponsorBlock integrado** con marcas verdes sobre la línea de tiempo.
- **Favoritos e historial** guardados en `localStorage` del televisor.
- **Control remoto desde el celular** (`/remote.html`).
