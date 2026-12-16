'use strict';

const lib = require('./_lib');

// Limite de chunk por peticion (1.5 MB) para mantenerse siempre debajo del limite 4.5 MB de Vercel
const MAX_CHUNK_BYTES = 1572864;

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end();
  }

  const q = lib.getQuery(req);
  const videoId = (q.v || '').trim();
  const quality = (q.q || '720').trim();
  const kind = (q.kind || 'video').trim();

  if (!lib.isValidVideoId(videoId)) {
    return lib.sendJson(res, 400, { ok: false, error: 'videoId invalido' });
  }
  if (kind !== 'video' && kind !== 'audio' && kind !== 'muxed') {
    return lib.sendJson(res, 400, { ok: false, error: 'kind invalido' });
  }

  try {
    const info = await lib.resolveVideoStreams(videoId, quality);
    const track = kind === 'muxed' ? info.muxed : (kind === 'audio' ? info.audio : info.video);
    if (!track || !track.url) {
      return lib.sendJson(res, 404, { ok: false, error: 'Pista no disponible: ' + kind });
    }

    const totalSize = track.contentLength || 0;
    const rangeHdr = req.headers.range || '';
    let start = 0;
    let end = totalSize > 0 ? Math.min(MAX_CHUNK_BYTES - 1, totalSize - 1) : (MAX_CHUNK_BYTES - 1);

    if (q.start !== undefined && q.start !== '') {
      start = Math.max(0, Number(q.start) || 0);
      const reqEnd = (q.end !== undefined && q.end !== '') ? Number(q.end) : (start + MAX_CHUNK_BYTES - 1);
      end = Math.min(reqEnd, start + MAX_CHUNK_BYTES - 1);
      if (totalSize > 0 && end >= totalSize) {
        end = totalSize - 1;
      }
    } else if (rangeHdr) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(rangeHdr.trim());
      if (m) {
        start = Number(m[1]) || 0;
        const reqEnd = m[2] ? Number(m[2]) : (start + MAX_CHUNK_BYTES - 1);
        end = Math.min(reqEnd, start + MAX_CHUNK_BYTES - 1);
        if (totalSize > 0 && end >= totalSize) {
          end = totalSize - 1;
        }
      }
    }

    if (totalSize > 0 && start >= totalSize) {
      res.statusCode = 416;
      res.setHeader('Content-Range', 'bytes */' + totalSize);
      return res.end();
    }

    const upstreamRange = 'bytes=' + start + '-' + end;
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, 9000);

    try {
      const up = await fetch(track.url, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: {
          'User-Agent': info.ua,
          'Range': upstreamRange
        },
        signal: ctrl.signal
      });

      if (!up.ok && up.status !== 206) {
        return lib.sendJson(res, 502, { ok: false, error: 'Upstream respondio HTTP ' + up.status });
      }

      const ct = kind === 'audio' ? 'audio/mp4' : 'video/mp4';
      const contentRange = up.headers.get('content-range');
      const contentLength = up.headers.get('content-length');

      res.statusCode = contentRange ? 206 : up.status;
      res.setHeader('Content-Type', ct);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (contentLength) res.setHeader('Content-Length', contentLength);

      if (req.method === 'HEAD') {
        return res.end();
      }

      const buf = Buffer.from(await up.arrayBuffer());
      res.setHeader('Content-Length', String(buf.length));
      return res.end(buf);
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    return lib.sendJson(res, 502, { ok: false, error: e.message || 'Error en proxy de stream' });
  }
};
