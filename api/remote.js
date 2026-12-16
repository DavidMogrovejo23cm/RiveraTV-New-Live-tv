'use strict';

/**
 * Cola en memoria para enviar busquedas o videos desde el celular al TV (/remote.html -> TV).
 * Nota: en modo local (server.js) es 100% persistente en RAM; en Vercel serverless puede resetearse
 * si la instancia entra en reposo (aun asi util durante sesiones activas).
 */
const lib = require('./_lib');

let lastEvent = { seq: 0, type: null, payload: null, ts: 0 };

function readBody(req) {
  return new Promise(function (resolve, reject) {
    let raw = '';
    req.on('data', function (chunk) {
      raw += chunk;
      if (raw.length > 8192) {
        reject(new Error('Body demasiado grande'));
      }
    });
    req.on('end', function () {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('JSON invalido'));
      }
    });
    req.on('error', reject);
  });
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.end();
  }

  if (req.method === 'GET') {
    return lib.sendJson(res, 200, { ok: true, event: lastEvent });
  }

  if (req.method === 'POST') {
    try {
      const body = (req.body && typeof req.body === 'object') ? req.body : await readBody(req);
      const type = String(body.type || '').trim();
      if (type !== 'search' && type !== 'play' && type !== 'control') {
        return lib.sendJson(res, 400, { ok: false, error: 'Tipo invalido (use search, play o control)' });
      }
      lastEvent = {
        seq: lastEvent.seq + 1,
        type: type,
        payload: String(body.payload || '').slice(0, 200),
        ts: Date.now()
      };
      return lib.sendJson(res, 200, { ok: true, event: lastEvent });
    } catch (e) {
      return lib.sendJson(res, 400, { ok: false, error: e.message });
    }
  }

  return lib.sendJson(res, 405, { ok: false, error: 'Metodo no permitido' });
};
