'use strict';

/**
 * Videos recomendados / relacionados para mostrar dentro del reproductor ("A continuacion").
 * Usa YouTube Innertube /youtubei/v1/next (soporta lockupViewModel y compactVideoRenderer).
 * GET /api/related?v=VIDEO_ID
 */
const lib = require('./_lib');

function extractLockupMeta(lm) {
  let channel = 'YouTube';
  let duration = '';
  try {
    const rows = lm.metadata && lm.metadata.lockupMetadataViewModel &&
      lm.metadata.lockupMetadataViewModel.metadata &&
      lm.metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel &&
      lm.metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel.metadataRows;
    if (Array.isArray(rows) && rows[0] && Array.isArray(rows[0].metadataParts) && rows[0].metadataParts[0]) {
      const part = rows[0].metadataParts[0];
      if (part.text && part.text.content) channel = part.text.content;
    }
  } catch (e) {}

  try {
    const overlays = lm.contentImage && lm.contentImage.thumbnailViewModel && lm.contentImage.thumbnailViewModel.overlays;
    if (Array.isArray(overlays)) {
      for (let i = 0; i < overlays.length; i++) {
        const badges = overlays[i].thumbnailOverlayBadgeViewModel && overlays[i].thumbnailOverlayBadgeViewModel.thumbnailBadges;
        if (Array.isArray(badges) && badges[0] && badges[0].thumbnailBadgeViewModel && badges[0].thumbnailBadgeViewModel.text) {
          duration = badges[0].thumbnailBadgeViewModel.text;
          break;
        }
      }
    }
  } catch (e2) {}

  return { channel: channel, duration: duration };
}

function collectRelated(data, currentId, limit) {
  const results = [];
  const seen = new Set([currentId]);

  function walk(node) {
    if (!node || typeof node !== 'object' || results.length >= limit) return;

    if (node.lockupViewModel && node.lockupViewModel.contentId &&
        node.lockupViewModel.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO') {
      const lm = node.lockupViewModel;
      const vid = lm.contentId;
      if (lib.isValidVideoId(vid) && !seen.has(vid)) {
        const title = lm.metadata && lm.metadata.lockupMetadataViewModel &&
          lm.metadata.lockupMetadataViewModel.title && lm.metadata.lockupMetadataViewModel.title.content;
        if (title) {
          seen.add(vid);
          const meta = extractLockupMeta(lm);
          results.push({
            id: vid,
            title: title,
            channel: meta.channel,
            duration: meta.duration,
            thumb: 'https://i.ytimg.com/vi/' + vid + '/mqdefault.jpg'
          });
        }
      }
      return;
    }

    if (node.compactVideoRenderer && node.compactVideoRenderer.videoId) {
      const cv = node.compactVideoRenderer;
      const vid = cv.videoId;
      if (lib.isValidVideoId(vid) && !seen.has(vid)) {
        const title = (cv.title && (cv.title.simpleText || (cv.title.runs && cv.title.runs[0] && cv.title.runs[0].text))) || '';
        const chan = (cv.longBylineText && cv.longBylineText.runs && cv.longBylineText.runs[0] && cv.longBylineText.runs[0].text) || 'YouTube';
        const dur = (cv.lengthText && cv.lengthText.simpleText) || '';
        if (title) {
          seen.add(vid);
          results.push({
            id: vid,
            title: title,
            channel: chan,
            duration: dur,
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

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end();
  }

  const q = lib.getQuery(req);
  const videoId = (q.v || '').trim();
  const limit = Math.min(Math.max(Number(q.limit) || 10, 1), 16);

  if (!lib.isValidVideoId(videoId)) {
    return lib.sendJson(res, 400, { ok: false, error: 'videoId invalido' });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 7000);

  try {
    const up = await fetch('https://www.youtube.com/youtubei/v1/next?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
      },
      body: JSON.stringify({
        videoId: videoId,
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20250213.05.00',
            hl: 'es',
            gl: 'EC'
          }
        }
      }),
      signal: ctrl.signal
    });

    if (!up.ok) {
      throw new Error('YouTube next respondio HTTP ' + up.status);
    }
    const data = await up.json();
    const items = collectRelated(data, videoId, limit);

    return lib.sendJson(res, 200, {
      ok: true,
      id: videoId,
      count: items.length,
      items: items
    });
  } catch (e) {
    return lib.sendJson(res, 502, {
      ok: false,
      error: e.message || 'No se pudieron cargar videos recomendados'
    });
  } finally {
    clearTimeout(timer);
  }
};
