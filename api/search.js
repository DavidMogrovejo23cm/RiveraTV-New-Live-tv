'use strict';

const lib = require('./_lib');

const DEFAULT_CATEGORIES = {
  inicio: 'documentales 4k naturaleza musica en vivo',
  musica: 'musica latina mix 2026',
  gaming: 'gameplay videojuegos 2026',
  ciencia: 'documentales ciencia universo espanol',
  deportes: 'mejores goles futbol resumen'
};

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end();
  }
  const q = lib.getQuery(req);
  const rawQuery = (q.q || '').trim();
  const cat = (q.cat || 'inicio').toLowerCase();
  const query = rawQuery || DEFAULT_CATEGORIES[cat] || DEFAULT_CATEGORIES.inicio;

  try {
    const items = await lib.searchYouTube(query, q.limit || 16);
    return lib.sendJson(res, 200, {
      ok: true,
      query: query,
      count: items.length,
      items: items
    });
  } catch (e) {
    return lib.sendJson(res, 502, {
      ok: false,
      error: e.message || 'Error consultando YouTube'
    });
  }
};
