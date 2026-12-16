'use strict';

const lib = require('./_lib');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end();
  }
  const q = lib.getQuery(req);
  const videoId = (q.v || '').trim();
  const quality = (q.q || '720').trim();

  if (!lib.isValidVideoId(videoId)) {
    return lib.sendJson(res, 400, { ok: false, error: 'Parametro v (videoId de 11 caracteres) invalido' });
  }

  try {
    const [info, segments] = await Promise.all([
      lib.resolveVideoStreams(videoId, quality),
      lib.fetchSponsorBlock(videoId)
    ]);

    const qs = '?v=' + encodeURIComponent(videoId) + '&q=' + encodeURIComponent(quality);

    return lib.sendJson(res, 200, {
      ok: true,
      id: info.id,
      title: info.title,
      channel: info.channel,
      duration: info.duration,
      client: info.client,
      mode: info.mode,
      qualities: info.qualities,
      videoUrl: info.mode === 'muxed'
        ? '/api/proxy' + qs + '&kind=muxed'
        : '/api/proxy' + qs + '&kind=video',
      audioUrl: info.mode !== 'muxed' && info.audio
        ? '/api/proxy' + qs + '&kind=audio'
        : null,
      videoTrack: info.video
        ? {
            width: info.video.width,
            height: info.video.height,
            fps: info.video.fps,
            itag: info.video.itag,
            mimeType: info.video.mimeType,
            size: info.video.contentLength,
            initEnd: info.video.initEnd,
            indexStart: info.video.indexStart,
            indexEnd: info.video.indexEnd
          }
        : null,
      audioTrack: info.audio
        ? {
            itag: info.audio.itag,
            mimeType: info.audio.mimeType,
            size: info.audio.contentLength,
            initEnd: info.audio.initEnd,
            indexStart: info.audio.indexStart,
            indexEnd: info.audio.indexEnd
          }
        : null,
      sponsorSegments: segments
    });
  } catch (e) {
    return lib.sendJson(res, 502, {
      ok: false,
      error: e.message || 'No se pudo resolver el stream del video'
    });
  }
};
