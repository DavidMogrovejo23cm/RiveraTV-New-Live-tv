'use strict';

try { require('dns').setDefaultResultOrder('ipv4first'); } catch (e) {}

/**
 * Generador y cache de sesion YouTube + WebPO Token (BotGuard) compatible con
 * Node.js local y Vercel Serverless.
 *
 * Resuelve el corte HTTP 403 a los 60 segundos proporcionando:
 *  1) HLS completo (VISIONOS: 720p/480p/360p H.264 + AAC sin limite de 60s)
 *  2) MP4 muxed completo (MWEB itag 18: 360p H.264 + AAC con HTTP 206 hasta el final)
 */

const SESSION_TTL_MS = 90 * 60 * 1000; // 90 minutos
const STREAM_TTL_MS = 15 * 60 * 1000;  // 15 minutos

let sessionCache = null;
let sessionPromise = null;
let evalConfigured = false;
const videoCache = new Map();

async function createFreshSession() {
  const [{ BotGuardClient, getChallenge }, { WebPoMinter }, { JSDOM }, ytMod] = await Promise.all([
    import('bgutils-js/botguard'),
    import('bgutils-js/webpo'),
    import('jsdom'),
    import('youtubei.js')
  ]);

  const { Innertube, ClientType, Platform } = ytMod;

  if (!evalConfigured) {
    Platform.shim.eval = async function (data, env) {
      const props = [];
      if (env.n) props.push('n: exportedVars.nFunction(' + JSON.stringify(env.n) + ')');
      if (env.sig) props.push('sig: exportedVars.sigFunction(' + JSON.stringify(env.sig) + ')');
      const code = data.output + '\nreturn { ' + props.join(', ') + ' }';
      return new Function(code)();
    };
    evalConfigured = true;
  }

  const ytInit = await Innertube.create({ retrieve_player: false });
  const visitorData = ytInit.session.context.client.visitorData;

  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://www.youtube.com/',
    pretendToBeVisual: true
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    location: dom.window.location,
    origin: dom.window.origin
  });

  const requestKey = 'O43z0dpjhgX20SCx4KAo';
  const challenge = await getChallenge({
    fetchFunction: function (input, init) { return fetch(input, init); },
    requestKey: requestKey
  });

  const interp = challenge && challenge.interpreterJavascript &&
    challenge.interpreterJavascript.privateDoNotAccessOrElseSafeScriptWrappedValue;
  if (!interp) {
    throw new Error('No se obtuvo el interprete BotGuard');
  }
  new Function(interp)();

  const bgClient = await BotGuardClient.create({
    globalObject: globalThis,
    globalName: challenge.globalName,
    program: challenge.program
  });

  const webPoSignalOutput = [];
  const bgResp = await bgClient.snapshot({ webPoSignalOutput: webPoSignalOutput });

  const itRes = await fetch('https://jnn-pa.googleapis.com/$rpc/google.internal.waa.v1.Waa/GenerateIT', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json+protobuf',
      'x-goog-api-key': 'AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw',
      'x-user-agent': 'grpc-web-javascript/0.1'
    },
    body: JSON.stringify([requestKey, bgResp])
  });
  if (!itRes.ok) {
    throw new Error('GenerateIT respondio HTTP ' + itRes.status);
  }
  const itRaw = await itRes.json();
  const minter = await WebPoMinter.create({
    integrityToken: itRaw[0],
    estimatedTtlSecs: itRaw[1],
    mintRefreshThreshold: itRaw[2],
    websafeFallbackToken: itRaw[3]
  }, webPoSignalOutput);

  const poToken = await minter.mintAsWebsafeString(visitorData);
  const yt = await Innertube.create({
    po_token: poToken,
    visitor_data: visitorData,
    generate_session_locally: true
  });

  return {
    yt: yt,
    ClientType: ClientType,
    poToken: poToken,
    visitorData: visitorData,
    expiresAt: Date.now() + SESSION_TTL_MS
  };
}

async function getSession(forceRefresh) {
  if (!forceRefresh && sessionCache && sessionCache.expiresAt > Date.now()) {
    return sessionCache;
  }
  if (!sessionPromise) {
    sessionPromise = createFreshSession()
      .then(function (s) {
        sessionCache = s;
        sessionPromise = null;
        return s;
      })
      .catch(function (e) {
        sessionPromise = null;
        throw e;
      });
  }
  return sessionPromise;
}

async function resolveFullVideo(videoId, needMp4) {
  const cached = videoCache.get(videoId);
  if (cached && cached.expiresAt > Date.now()) {
    if (!needMp4 || cached.data.mp4Url) {
      return cached.data;
    }
  }

  let session = await getSession(false);
  let vInfo = null;
  let hlsManifestUrl = null;
  let title = 'Video de YouTube';
  let channel = 'YouTube';
  let duration = 0;

  // 1. Intentar VISIONOS (HLS completo 720p/480p/360p H.264 + AAC sin limite de 60s)
  try {
    vInfo = await session.yt.getBasicInfo(videoId, { client: session.ClientType.VISIONOS });
    if (vInfo && vInfo.playability_status && vInfo.playability_status.status === 'OK') {
      hlsManifestUrl = (vInfo.streaming_data && vInfo.streaming_data.hls_manifest_url) || null;
      const bi = vInfo.basic_info || {};
      if (bi.title) title = bi.title;
      if (bi.author) channel = bi.author;
      if (bi.duration) duration = Number(bi.duration) || 0;
    }
  } catch (e) {
    // Reintentar con sesion fresca si fallo
    try {
      session = await getSession(true);
      vInfo = await session.yt.getBasicInfo(videoId, { client: session.ClientType.VISIONOS });
      if (vInfo && vInfo.playability_status && vInfo.playability_status.status === 'OK') {
        hlsManifestUrl = (vInfo.streaming_data && vInfo.streaming_data.hls_manifest_url) || null;
        const bi = vInfo.basic_info || {};
        if (bi.title) title = bi.title;
        if (bi.author) channel = bi.author;
        if (bi.duration) duration = Number(bi.duration) || 0;
      }
    } catch (e2) {}
  }

  // 2. Obtener MP4 muxed completo (MWEB itag 18) si se solicito o si VISIONOS no dio HLS
  let mp4Url = (cached && cached.data && cached.data.mp4Url) || null;
  let mp4Length = (cached && cached.data && cached.data.mp4Length) || 0;

  if (needMp4 || !hlsManifestUrl) {
    try {
      const mInfo = await session.yt.getBasicInfo(videoId, { client: session.ClientType.MWEB });
      const bi = (mInfo && mInfo.basic_info) || {};
      if (title === 'Video de YouTube' && bi.title) title = bi.title;
      if (channel === 'YouTube' && bi.author) channel = bi.author;
      if (!duration && bi.duration) duration = Number(bi.duration) || 0;

      const fmts = (mInfo && mInfo.streaming_data && mInfo.streaming_data.formats) || [];
      const f18 = fmts.find(function (f) { return f.itag === 18; }) || fmts[0];
      if (f18) {
        let u = await f18.decipher(session.yt.session.player);
        if (u && session.poToken && u.indexOf('pot=') === -1) {
          u += '&pot=' + encodeURIComponent(session.poToken);
        }
        mp4Url = u;
        mp4Length = Number(f18.content_length) || 0;
      }
    } catch (e3) {}
  }

  if (!hlsManifestUrl && !mp4Url) {
    throw new Error('No se pudo obtener stream reproducible para este video');
  }

  const out = {
    id: videoId,
    title: title,
    channel: channel,
    duration: duration,
    hlsManifestUrl: hlsManifestUrl,
    mp4Url: mp4Url,
    mp4Length: mp4Length
  };
  videoCache.set(videoId, { expiresAt: Date.now() + STREAM_TTL_MS, data: out });
  return out;
}

module.exports = {
  getSession: getSession,
  resolveFullVideo: resolveFullVideo
};
