#!/usr/bin/env node
'use strict';

try { require('dns').setDefaultResultOrder('ipv4first'); } catch (e) {}

/**
 * Servidor local para Dev TV (CachyOS / LAN).
 * Reutiliza exactamente las mismas funciones de /api/* que Vercel Serverless,
 * anade soporte HTTP 206 Range para archivos estaticos (como test.mp4)
 * y remux en vivo opcional (/api/mux) con ffmpeg -c copy cuando ffmpeg esta disponible.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const lib = require('./api/_lib');
const apiSearch = require('./api/search');
const apiSuggest = require('./api/suggest');
const apiRelated = require('./api/related');
const apiStream = require('./api/stream');
const apiHls = require('./api/hls');
const apiProxy = require('./api/proxy');
const apiSponsorBlock = require('./api/sponsorblock');
const apiRemote = require('./api/remote');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 8000);

// Detectar si ffmpeg esta disponible en la maquina local para remux sin recodificar
const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
if (hasFfmpeg) {
  process.env.RIVIERA_LOCAL_FFMPEG = '1';
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

async function handleLocalMux(req, res) {
  if (!hasFfmpeg) {
    return lib.sendJson(res, 501, { ok: false, error: 'ffmpeg no esta disponible en este servidor' });
  }
  const q = lib.getQuery(req);
  const videoId = (q.v || '').trim();
  const quality = (q.q || '720').trim();
  if (!lib.isValidVideoId(videoId)) {
    return lib.sendJson(res, 400, { ok: false, error: 'videoId invalido' });
  }
  try {
    const info = await lib.resolveVideoStreams(videoId, quality);
    if (!info.video || !info.video.url || !info.audio || !info.audio.url) {
      return lib.sendJson(res, 404, { ok: false, error: 'Faltan pistas video/audio para remux' });
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');

    const args = [
      '-loglevel', 'error',
      '-user_agent', info.ua, '-i', info.video.url,
      '-user_agent', info.ua, '-i', info.audio.url,
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-c', 'copy',
      '-f', 'mp4',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      'pipe:1'
    ];

    const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    ff.stdout.pipe(res);

    let errLog = '';
    ff.stderr.on('data', function (d) {
      if (errLog.length < 1000) errLog += d.toString();
    });

    req.on('close', function () {
      if (!ff.killed) ff.kill('SIGKILL');
    });

    ff.on('exit', function (code) {
      if (code && code !== 0 && !res.headersSent) {
        lib.sendJson(res, 502, { ok: false, error: 'ffmpeg fallo: ' + errLog });
      }
    });
  } catch (e) {
    if (!res.headersSent) {
      lib.sendJson(res, 502, { ok: false, error: e.message });
    }
  }
}

function serveStatic(req, res, pathname) {
  let clean = pathname === '/' ? '/index.html' : pathname;
  const rel = path.normalize(clean).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(ROOT, rel);
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('Archivo no encontrado');
  }

  const stat = fs.statSync(full);
  const ext = path.extname(full).toLowerCase();
  const ctype = MIME[ext] || 'application/octet-stream';
  const rangeHdr = req.headers.range;

  res.setHeader('Content-Type', ctype);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-cache');

  if (rangeHdr) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHdr.trim());
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : (stat.size - 1);
      if (start >= stat.size || start > end) {
        res.statusCode = 416;
        res.setHeader('Content-Range', 'bytes */' + stat.size);
        return res.end();
      }
      res.statusCode = 206;
      res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + stat.size);
      res.setHeader('Content-Length', String(end - start + 1));
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(full, { start: start, end: end }).pipe(res);
    }
  }

  res.statusCode = 200;
  res.setHeader('Content-Length', String(stat.size));
  if (req.method === 'HEAD') return res.end();
  return fs.createReadStream(full).pipe(res);
}

const server = http.createServer(async function (req, res) {
  const urlObj = new URL(req.url, 'http://localhost');
  const pathname = urlObj.pathname;

  try {
    if (pathname === '/api/search') return await apiSearch(req, res);
    if (pathname === '/api/suggest') return await apiSuggest(req, res);
    if (pathname === '/api/related') return await apiRelated(req, res);
    if (pathname === '/api/stream') return await apiStream(req, res);
    if (pathname === '/api/hls') return await apiHls(req, res);
    if (pathname === '/api/proxy') return await apiProxy(req, res);
    if (pathname === '/api/sponsorblock') return await apiSponsorBlock(req, res);
    if (pathname === '/api/remote') return await apiRemote(req, res);
    if (pathname === '/api/mux') return await handleLocalMux(req, res);
    return serveStatic(req, res, pathname);
  } catch (e) {
    if (!res.headersSent) {
      return lib.sendJson(res, 500, { ok: false, error: e.message || 'Error interno' });
    }
  }
});

server.listen(PORT, '0.0.0.0', function () {
  console.log('Dev TV corriendo en http://0.0.0.0:' + PORT + '/');
  console.log('Control movil:      http://192.168.18.95:' + PORT + '/remote.html');
  console.log('Remux local ffmpeg: ' + (hasFfmpeg ? 'ACTIVO (/api/mux)' : 'no disponible (usando modo dual)'));
});
