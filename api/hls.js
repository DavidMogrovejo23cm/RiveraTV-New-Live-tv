'use strict';

/**
 * Proxy seguro de playlists y segmentos HLS de YouTube (VISIONOS).
 * - Solo permite upstream *.googlevideo.com sobre HTTPS (evita SSRF).
 * - Filtra el master playlist a variantes H.264 (avc1) compatibles con Chromium 53 / MT5658
 *   y reescribe las URLs para que el TV descargue todo desde el mismo origen.
 *
 * Rutas:
 *   GET /api/hls?v=VIDEO_ID&q=720   -> Master playlist .m3u8 filtrado
 *   GET /api/hls?t=pl&u=BASE64URL   -> Sub-playlist .m3u8 de video o audio
 *   GET /api/hls?t=seg&u=BASE64URL  -> Segmento MPEG-TS (.ts)
 */
const lib = require('./_lib');
const pot = require('./_pot');

function encodeUrl(u) {
  return Buffer.from(u, 'utf8').toString('base64url');
}

function decodeUrl(b64) {
  try {
    const raw = Buffer.from(String(b64 || ''), 'base64url').toString('utf8');
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith('.googlevideo.com') && host !== 'googlevideo.com') return null;
    return parsed.toString();
  } catch (e) {
    return null;
  }
}

function filterAndRewriteMaster(masterText, preferredQuality) {
  const targetH = preferredQuality === '360' ? 360 : (preferredQuality === '480' ? 480 : 720);
  const lines = masterText.split(/\r?\n/);

  const audioLines = [];
  const videoVariants = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-MEDIA:TYPE=AUDIO') || (line.startsWith('#EXT-X-MEDIA:') && line.indexOf('TYPE=AUDIO') !== -1)) {
      // Reescribir URI="..."
      const rewritten = line.replace(/URI="([^"]+)"/, function (_, uri) {
        return 'URI="/api/hls?t=pl&u=' + encodeUrl(uri) + '"';
      });
      audioLines.push(rewritten);
      continue;
    }

    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const nextUrl = (lines[i + 1] || '').trim();
      if (!nextUrl || !nextUrl.startsWith('http')) continue;
      // Solo variantes H.264 (avc1) — Chromium 53 en MT5658 decodifica H.264 por hardware
      if (line.indexOf('avc1') === -1) continue;
      const resM = /RESOLUTION=(\d+)x(\d+)/.exec(line);
      const fpsM = /FRAME-RATE=(\d+)/.exec(line);
      const height = resM ? Number(resM[2]) : 360;
      const fps = fpsM ? Number(fpsM[1]) : 30;
      if (height > 720) continue; // Limite fisico del TV 1280x720
      videoVariants.push({
        inf: line,
        url: nextUrl,
        height: height,
        fps: fps
      });
      i++;
    }
  }

  // Elegir la mejor variante cercana a preferredQuality (prefiriendo 30fps en 720p si existe)
  videoVariants.sort(function (a, b) {
    const aOver = a.height > targetH ? 1 : 0;
    const bOver = b.height > targetH ? 1 : 0;
    if (aOver !== bOver) return aOver - bOver;
    const aDist = Math.abs(a.height - targetH);
    const bDist = Math.abs(b.height - targetH);
    if (aDist !== bDist) return aDist - bDist;
    return a.fps - b.fps;
  });

  // Dejar la calidad elegida primero (y hasta 1 variante menor como respaldo)
  const chosen = videoVariants.slice(0, 1);

  const out = ['#EXTM3U', '#EXT-X-INDEPENDENT-SEGMENTS'];
  for (let a = 0; a < audioLines.length; a++) {
    out.push(audioLines[a]);
  }
  for (let v = 0; v < chosen.length; v++) {
    out.push(chosen[v].inf);
    out.push('/api/hls?t=pl&u=' + encodeUrl(chosen[v].url));
  }
  return out.join('\n') + '\n';
}

function rewriteMediaPlaylist(plText) {
  const lines = plText.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('https://')) {
      out.push('/api/hls?t=seg&u=' + encodeUrl(trimmed));
    } else if (trimmed.startsWith('#EXT-X-MAP:')) {
      out.push(trimmed.replace(/URI="([^"]+)"/, function (_, uri) {
        return 'URI="/api/hls?t=seg&u=' + encodeUrl(uri) + '"';
      }));
    } else {
      out.push(line);
    }
  }
  return out.join('\n');
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end();
  }

  const q = lib.getQuery(req);

  // 1. Master playlist por videoId
  if (q.v) {
    const videoId = (q.v || '').trim();
    const quality = (q.q || '720').trim();
    if (!lib.isValidVideoId(videoId)) {
      return lib.sendJson(res, 400, { ok: false, error: 'videoId invalido' });
    }
    try {
      const info = await pot.resolveFullVideo(videoId, false);
      if (!info.hlsManifestUrl) {
        return lib.sendJson(res, 404, { ok: false, error: 'HLS no disponible para este video' });
      }
      const up = await fetch(info.hlsManifestUrl);
      if (!up.ok) {
        return lib.sendJson(res, 502, { ok: false, error: 'Master HLS HTTP ' + up.status });
      }
      const masterText = await up.text();
      const filtered = filterAndRewriteMaster(masterText, quality);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      return res.end(filtered);
    } catch (e) {
      return lib.sendJson(res, 502, { ok: false, error: e.message || 'Error cargando master HLS' });
    }
  }

  // 2. Sub-playlist (.m3u8) o segmento (.ts)
  const kind = (q.t || '').trim();
  const targetUrl = decodeUrl(q.u);
  if (!targetUrl || (kind !== 'pl' && kind !== 'seg')) {
    return lib.sendJson(res, 400, { ok: false, error: 'Parametros HLS invalidos' });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 9500);
  try {
    const up = await fetch(targetUrl, { signal: ctrl.signal });
    if (!up.ok) {
      return lib.sendJson(res, 502, { ok: false, error: 'HLS upstream HTTP ' + up.status });
    }

    if (kind === 'pl') {
      const txt = await up.text();
      const rewritten = rewriteMediaPlaylist(txt);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      return res.end(rewritten);
    }

    // Segmento MPEG-TS (.ts)
    const buf = Buffer.from(await up.arrayBuffer());
    res.statusCode = 200;
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.end(buf);
  } catch (e) {
    return lib.sendJson(res, 502, { ok: false, error: e.message || 'Error en segmento HLS' });
  } finally {
    clearTimeout(timer);
  }
};
