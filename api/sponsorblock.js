'use strict';

const lib = require('./_lib');

module.exports = async function handler(req, res) {
  const q = lib.getQuery(req);
  const videoId = (q.v || '').trim();
  if (!lib.isValidVideoId(videoId)) {
    return lib.sendJson(res, 400, { ok: false, error: 'videoId invalido' });
  }
  const segments = await lib.fetchSponsorBlock(videoId);
  return lib.sendJson(res, 200, { ok: true, id: videoId, segments: segments });
};
