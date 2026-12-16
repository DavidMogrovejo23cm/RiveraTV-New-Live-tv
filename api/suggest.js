'use strict';

/**
 * Autocompletado en vivo de busquedas de YouTube (sin API key, sin dependencias).
 * GET /api/suggest?q=texto
 */
const lib = require('./_lib');

const DEFAULT_SUGGESTIONS = [
  'musica 2026',
  'documentales 4k',
  'resumen futbol',
  'gameplay',
  'lofi hip hop',
  'trailers peliculas'
];

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end();
  }

  const q = lib.getQuery(req);
  const query = (q.q || '').trim().slice(0, 80);

  if (!query) {
    return lib.sendJson(res, 200, { ok: true, query: '', suggestions: DEFAULT_SUGGESTIONS });
  }

  const url = 'https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=es&q=' + encodeURIComponent(query);
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 4000);

  try {
    const up = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
      },
      signal: ctrl.signal
    });
    if (!up.ok) {
      return lib.sendJson(res, 200, { ok: true, query: query, suggestions: [] });
    }
    const data = await up.json();
    const list = Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
    const cleaned = list
      .filter(function (s) { return typeof s === 'string' && s.trim().length > 0; })
      .slice(0, 7);

    return lib.sendJson(res, 200, {
      ok: true,
      query: query,
      suggestions: cleaned
    });
  } catch (e) {
    return lib.sendJson(res, 200, { ok: true, query: query, suggestions: [] });
  } finally {
    clearTimeout(timer);
  }
};
