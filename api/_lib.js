'use strict';

/**
 * Libreria compartida (sin dependencias externas) para Vercel Serverless y servidor local Node.js.
 * - Busqueda de YouTube parseando ytInitialData.
 * - Extraccion de streams MP4 H.264 + AAC via YouTube Innertube (clientes IOS / ANDROID).
 * - Consulta de segmentos SponsorBlock.
 * - Cache en memoria de corta duracion para respuestas rapidas.
 */

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const WEB_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const INNERTUBE_CLIENTS = [
  {
    name: 'IOS',
    ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    client: {
      clientName: 'IOS',
      clientVersion: '20.10.4',
      deviceMake: 'Apple',
      deviceModel: 'iPhone16,2',
      osName: 'iPhone',
      osVersion: '18.3.2.22D82',
      hl: 'es',
      gl: 'EC'
    }
  },
  {
    name: 'ANDROID',
    ua: 'com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip',
    client: {
      clientName: 'ANDROID',
      clientVersion: '20.10.38',
      androidSdkVersion: 30,
      hl: 'es',
      gl: 'EC'
    }
  }
];

const streamCache = new Map();
const STREAM_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutos

function isValidVideoId(id) {
  return typeof id === 'string' && VIDEO_ID_RE.test(id);
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function getQuery(req) {
  const url = new URL(req.url, 'http://localhost');
  return Object.fromEntries(url.searchParams.entries());
}

function extractText(node) {
  if (!node) return '';
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (Array.isArray(node.runs)) {
    return node.runs.map(function (r) { return r.text || ''; }).join('');
  }
  return '';
}

function extractYtInitialData(html) {
  const markers = ['var ytInitialData = ', 'window["ytInitialData"] = ', 'ytInitialData = '];
  for (let i = 0; i < markers.length; i++) {
    const idx = html.indexOf(markers[i]);
    if (idx === -1) continue;
    const start = html.indexOf('{', idx + markers[i].length - 1);
    if (start === -1) continue;
    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let j = start; j < html.length; j++) {
      const ch = html[j];
      if (inStr) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inStr = false;
        }
      } else {
        if (ch === '"') {
          inStr = true;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0) {
            return JSON.parse(html.slice(start, j + 1));
          }
        }
      }
    }
  }
  return null;
}

function collectVideosFromInitialData(data, limit) {
  const results = [];
  const seen = new Set();

  function walk(node) {
    if (!node || typeof node !== 'object' || results.length >= limit) return;
    if (node.videoRenderer && node.videoRenderer.videoId) {
      const vr = node.videoRenderer;
      const vid = vr.videoId;
      if (isValidVideoId(vid) && !seen.has(vid)) {
        seen.add(vid);
        const title = extractText(vr.title);
        const channel = extractText(vr.ownerText) || extractText(vr.longBylineText) || extractText(vr.shortBylineText);
        const duration = extractText(vr.lengthText) || 'LIVE';
        const views = extractText(vr.shortViewCountText) || extractText(vr.viewCountText);
        const published = extractText(vr.publishedTimeText);
        if (title) {
          results.push({
            id: vid,
            title: title,
            channel: channel || 'YouTube',
            duration: duration,
            views: views,
            published: published,
            thumb: 'https://i.ytimg.com/vi/' + vid + '/mqdefault.jpg'
          });
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        walk(node[i]);
        if (results.length >= limit) break;
      }
    } else {
      const keys = Object.keys(node);
      for (let k = 0; k < keys.length; k++) {
        walk(node[keys[k]]);
        if (results.length >= limit) break;
      }
    }
  }

  walk(data);
  return results;
}

async function searchYouTube(query, limit) {
  const maxItems = Math.min(Math.max(Number(limit) || 16, 1), 24);
  const q = (query || '').trim() || 'musica en vivo 4k';
  const url = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q) + '&hl=es&gl=EC';
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 7000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': WEB_UA,
        'Accept-Language': 'es-419,es;q=0.9'
      },
      signal: ctrl.signal
    });
    if (!res.ok) {
      throw new Error('YouTube respondio HTTP ' + res.status);
    }
    const html = await res.text();
    const data = extractYtInitialData(html);
    if (!data) {
      throw new Error('No se pudo leer ytInitialData de YouTube');
    }
    return collectVideosFromInitialData(data, maxItems);
  } finally {
    clearTimeout(timer);
  }
}

function pickBestFormats(streamingData, preferredQuality) {
  const formats = Array.isArray(streamingData.formats) ? streamingData.formats : [];
  const adaptive = Array.isArray(streamingData.adaptiveFormats) ? streamingData.adaptiveFormats : [];

  // 1. Buscar formato muxed MP4 H.264 (video + audio en un solo archivo, ideal para TV)
  const muxedList = formats.filter(function (f) {
    return f.url && String(f.mimeType || '').indexOf('video/mp4') !== -1;
  });
  muxedList.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
  const muxed = muxedList[0] || null;

  // 2. Buscar formatos adaptive H.264 (avc1) en MP4
  const h264Videos = adaptive.filter(function (f) {
    const m = String(f.mimeType || '');
    return f.url && m.indexOf('video/mp4') !== -1 && m.indexOf('avc1') !== -1;
  });

  // Ordenar dando prioridad a la calidad solicitada y 30fps (mas estable en MT5658)
  const targetH = preferredQuality === '360' ? 360 : (preferredQuality === '480' ? 480 : 720);
  h264Videos.sort(function (a, b) {
    const ah = a.height || 0;
    const bh = b.height || 0;
    const aOver = ah > targetH ? 1 : 0;
    const bOver = bh > targetH ? 1 : 0;
    if (aOver !== bOver) return aOver - bOver;
    const aDist = Math.abs(ah - targetH);
    const bDist = Math.abs(bh - targetH);
    if (aDist !== bDist) return aDist - bDist;
    const aFps = a.fps || 30;
    const bFps = b.fps || 30;
    return aFps - bFps; // preferir 30fps sobre 60fps para estabilidad en TV 2017
  });

  // 3. Buscar audio AAC (audio/mp4)
  const aacAudios = adaptive.filter(function (f) {
    const m = String(f.mimeType || '');
    return f.url && m.indexOf('audio/mp4') !== -1;
  });
  aacAudios.sort(function (a, b) {
    // Preferir itag 140 (AAC-LC 128k) sobre 139
    if (a.itag === 140) return -1;
    if (b.itag === 140) return 1;
    return (b.bitrate || 0) - (a.bitrate || 0);
  });

  return {
    muxed: muxed,
    video: h264Videos[0] || null,
    audio: aacAudios[0] || null,
    qualities: Array.from(new Set(h264Videos.map(function (v) { return v.height; }).filter(Boolean)))
      .filter(function (h) { return h <= 720; })
      .sort(function (a, b) { return a - b; })
  };
}

async function resolveVideoStreams(videoId, preferredQuality) {
  if (!isValidVideoId(videoId)) {
    throw new Error('videoId invalido');
  }
  const qKey = preferredQuality || '720';
  const cacheKey = videoId + ':' + qKey;
  const cached = streamCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let lastErr = 'No se pudo obtener stream desde YouTube';
  for (let i = 0; i < INNERTUBE_CLIENTS.length; i++) {
    const cfg = INNERTUBE_CLIENTS[i];
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, 7000);
    try {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': cfg.ua
        },
        body: JSON.stringify({
          videoId: videoId,
          context: { client: cfg.client }
        }),
        signal: ctrl.signal
      });
      if (!res.ok) {
        lastErr = cfg.name + ' HTTP ' + res.status;
        continue;
      }
      const data = await res.json();
      const pStatus = data && data.playabilityStatus && data.playabilityStatus.status;
      if (pStatus !== 'OK' || !data.streamingData) {
        lastErr = cfg.name + ': ' + (pStatus || 'sin streamingData') + ' ' + ((data.playabilityStatus && data.playabilityStatus.reason) || '');
        continue;
      }
      const picked = pickBestFormats(data.streamingData, qKey);
      if (!picked.muxed && !picked.video) {
        lastErr = cfg.name + ': sin formatos MP4 H.264 disponibles';
        continue;
      }
      const vd = data.videoDetails || {};
      const out = {
        id: videoId,
        title: vd.title || 'Video de YouTube',
        channel: vd.author || 'YouTube',
        duration: Number(vd.lengthSeconds) || 0,
        client: cfg.name,
        ua: cfg.ua,
        mode: picked.muxed ? 'muxed' : 'mse',
        qualities: picked.qualities,
        muxed: picked.muxed
          ? {
              url: picked.muxed.url,
              itag: picked.muxed.itag,
              width: picked.muxed.width,
              height: picked.muxed.height,
              mimeType: picked.muxed.mimeType,
              contentLength: Number(picked.muxed.contentLength) || 0
            }
          : null,
        video: picked.video
          ? {
              url: picked.video.url,
              itag: picked.video.itag,
              width: picked.video.width,
              height: picked.video.height,
              fps: picked.video.fps || 30,
              mimeType: picked.video.mimeType,
              contentLength: Number(picked.video.contentLength) || 0,
              initEnd: picked.video.initRange ? Number(picked.video.initRange.end) : 0,
              indexStart: picked.video.indexRange ? Number(picked.video.indexRange.start) : 0,
              indexEnd: picked.video.indexRange ? Number(picked.video.indexRange.end) : 0
            }
          : null,
        audio: picked.audio
          ? {
              url: picked.audio.url,
              itag: picked.audio.itag,
              mimeType: picked.audio.mimeType,
              contentLength: Number(picked.audio.contentLength) || 0,
              initEnd: picked.audio.initRange ? Number(picked.audio.initRange.end) : 0,
              indexStart: picked.audio.indexRange ? Number(picked.audio.indexRange.start) : 0,
              indexEnd: picked.audio.indexRange ? Number(picked.audio.indexRange.end) : 0
            }
          : null
      };
      streamCache.set(cacheKey, { expiresAt: Date.now() + STREAM_CACHE_TTL_MS, data: out });
      return out;
    } catch (e) {
      lastErr = cfg.name + ': ' + e.message;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastErr);
}

async function fetchSponsorBlock(videoId) {
  if (!isValidVideoId(videoId)) return [];
  const cats = encodeURIComponent(JSON.stringify(['sponsor', 'selfpromo', 'intro', 'outro', 'interaction']));
  const url = 'https://sponsor.ajay.app/api/skipSegments?videoID=' + encodeURIComponent(videoId) + '&categories=' + cats;
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 3000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data
      .filter(function (s) { return Array.isArray(s.segment) && s.segment.length === 2; })
      .map(function (s) {
        return {
          category: s.category || 'sponsor',
          start: Number(s.segment[0]) || 0,
          end: Number(s.segment[1]) || 0
        };
      });
  } catch (e) {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  isValidVideoId: isValidVideoId,
  sendJson: sendJson,
  getQuery: getQuery,
  searchYouTube: searchYouTube,
  resolveVideoStreams: resolveVideoStreams,
  fetchSponsorBlock: fetchSponsorBlock
};
