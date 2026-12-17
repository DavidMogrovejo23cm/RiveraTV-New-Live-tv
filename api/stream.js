'use strict';

const lib = require('./_lib');
const pot = require('./_pot');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end();
  }
  const q = lib.getQuery(req);
  const videoId = (q.v || '').trim();
  const quality = (q.q || '720').trim();
  const preferMp4 = (q.mode === 'mp4');

  if (!lib.isValidVideoId(videoId)) {
    return lib.sendJson(res, 400, { ok: false, error: 'Parametro v (videoId de 11 caracteres) invalido' });
  }

  try {
    const [info, segments] = await Promise.all([
      pot.resolveFullVideo(videoId, preferMp4),
      lib.fetchSponsorBlock(videoId)
    ]);

    const qs = '?v=' + encodeURIComponent(videoId) + '&q=' + encodeURIComponent(quality);
    const hasHls = Boolean(info.hlsManifestUrl);
    const mode = (preferMp4 || !hasHls) ? 'mp4' : 'hls';

    return lib.sendJson(res, 200, {
      ok: true,
      id: info.id,
      title: info.title,
      channel: info.channel,
      duration: info.duration,
      mode: mode,
      quality: quality,
      hlsUrl: hasHls ? ('/api/hls' + qs) : null,
      mp4Url: '/api/proxy' + qs + '&kind=muxed',
      sponsorSegments: segments
    });
  } catch (e) {
    return lib.sendJson(res, 502, {
      ok: false,
      error: e.message || 'No se pudo resolver el stream del video'
    });
  }
};
