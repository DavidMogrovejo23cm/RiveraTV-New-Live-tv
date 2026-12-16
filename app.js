/* Dev TV — Estilo YouTube TV (Rojo y Negro) — 100% ES5 para Chromium 53 / Opera OMI 4.9
 * Incluye:
 * - Motor MSE con parser binario de MP4 sidx para SEEK REAL a cualquier minuto del video
 * - Barra de avance interactiva (Scrubber) con aceleracion progresiva estilo YouTube TV
 * - Auto-ocultacion rapida del HUD con display:none (2.2s)
 * - SponsorBlock con marcas verdes en la barra de progreso
 */
(function () {
  'use strict';

  var COLS = 3;
  var HUD_AUTO_HIDE_MS = 2200;
  var STORAGE_FAVS = 'devtv_favs_v1';
  var STORAGE_HIST = 'devtv_hist_v1';
  var STORAGE_PREFS = 'devtv_prefs_v2';

  var KB_ROWS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'DEL'],
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', 'CLR'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'SPACE'],
    ['Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BUSCAR']
  ];

  var prefs = loadJson(STORAGE_PREFS, {
    quality: '720',
    sponsorBlock: true,
    playMode: 'mse'
  });

  var state = {
    tab: 'home',
    section: 'cats',     /* 'nav' | 'cats' | 'grid' | 'kb' | 'settings' | 'player-bar' | 'player-btns' */
    navIndex: 0,
    catIndex: 0,
    activeCat: 'inicio',
    gridIndex: 0,
    kbIndex: 0,
    settingsIndex: 0,
    suggestIndex: 0,
    playerRow: 'bar',    /* 'bar' | 'btns' | 'related' */
    playerBtnIndex: 0,
    relatedIndex: 0,
    hudVisible: true,
    scrubbing: false,
    scrubTime: 0,
    scrubStreak: 0,
    scrubLastTs: 0,
    scrubDir: 0,
    searchText: '',
    suggestItems: [],
    suggestTimer: null,
    homeItems: [],
    searchItems: [],
    relatedItems: [],
    favItems: loadJson(STORAGE_FAVS, []),
    histItems: loadJson(STORAGE_HIST, []),
    playerOpen: false,
    currentVideo: null,
    currentStream: null,
    useDualAudio: false,
    sponsorSegments: [],
    lastSkippedIdx: -1,
    hudTimer: null,
    toastTimer: null,
    badgeTimer: null,
    remoteSeq: 0,
    lastKey: 'ninguna',
    mseSession: null
  };

  var elPillQuality = document.getElementById('pill-quality');
  var elPillSb = document.getElementById('pill-sb');
  var elPillKey = document.getElementById('pill-key');
  var elHomeStatus = document.getElementById('home-status');
  var elHomeGrid = document.getElementById('home-grid');
  var elSearchText = document.getElementById('search-input-text');
  var elSuggestRow = document.getElementById('suggest-row');
  var elSearchStatus = document.getElementById('search-status');
  var elSearchGrid = document.getElementById('search-grid');
  var elKbGrid = document.getElementById('keyboard-grid');
  var elFavsGrid = document.getElementById('favs-grid');
  var elHistGrid = document.getElementById('history-grid');
  var elDiagBox = document.getElementById('diag-box');
  var elRemoteTip = document.getElementById('remote-tip');
  var elFooterRemote = document.getElementById('footer-remote-url');

  var elOverlay = document.getElementById('player-overlay');
  var elVideo = document.getElementById('video-el');
  var elAudio = document.getElementById('audio-el');
  var elHud = document.getElementById('player-hud');
  var elHudTitle = document.getElementById('hud-title');
  var elHudChannel = document.getElementById('hud-channel');
  var elHudState = document.getElementById('hud-state');
  var elHudTime = document.getElementById('hud-time');
  var elHudInfo = document.getElementById('hud-info');
  var elScrubberRow = document.getElementById('scrubber-row');
  var elSeekTooltip = document.getElementById('seek-tooltip');
  var elProgressBuf = document.getElementById('progress-buf');
  var elProgressFill = document.getElementById('progress-fill');
  var elProgressThumb = document.getElementById('progress-thumb');
  var elProgressMarks = document.getElementById('progress-sb-marks');
  var elSbToast = document.getElementById('sb-toast');
  var elCenterBadge = document.getElementById('center-badge');
  var elBtnHudPlay = document.getElementById('btn-hud-play');
  var elBtnHudFav = document.getElementById('btn-hud-fav');
  var elBtnHudQual = document.getElementById('btn-hud-qual');
  var elBtnHudSb = document.getElementById('btn-hud-sb');
  var elRelatedDrawer = document.getElementById('related-drawer');
  var elRelatedRow = document.getElementById('related-row');
  var elRelatedHint = document.getElementById('related-hint');

  function loadJson(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return fallback;
  }

  function saveJson(key, val) {
    try {
      window.localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {}
  }

  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pad2(n) {
    n = Math.floor(n || 0);
    return (n < 10 ? '0' : '') + n;
  }

  function formatTime(sec) {
    if (!sec || isNaN(sec) || !isFinite(sec)) return '00:00';
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = Math.floor(sec % 60);
    if (h > 0) return h + ':' + pad2(m) + ':' + pad2(s);
    return pad2(m) + ':' + pad2(s);
  }

  function getDuration() {
    if (state.currentStream && state.currentStream.duration > 0) return state.currentStream.duration;
    if (elVideo.duration && isFinite(elVideo.duration)) return elVideo.duration;
    return 0;
  }

  function apiGet(url, cb) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.timeout = 12000;
    xhr.onreadystatechange = function () {
      if (xhr.readyState === 4) {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            cb(null, JSON.parse(xhr.responseText));
          } catch (e) {
            cb('Respuesta JSON invalida');
          }
        } else {
          var msg = 'HTTP ' + xhr.status;
          try {
            var j = JSON.parse(xhr.responseText);
            if (j && j.error) msg = j.error;
          } catch (e2) {}
          cb(msg);
        }
      }
    };
    xhr.ontimeout = function () { cb('Tiempo de espera agotado'); };
    xhr.onerror = function () { cb('Error de conexion'); };
    xhr.send();
  }

  /* ==================== PARSER BINARIO MP4 SIDX (SEEK EXACTO) ==================== */
  function parseSidx(arrayBuffer, indexEnd) {
    try {
      var dv = new DataView(arrayBuffer);
      if (arrayBuffer.byteLength < 32) return null;
      var pos = 4;
      var type = String.fromCharCode(dv.getUint8(pos), dv.getUint8(pos + 1), dv.getUint8(pos + 2), dv.getUint8(pos + 3));
      pos += 4;
      if (type !== 'sidx') return null;
      var ver = dv.getUint8(pos);
      pos += 4; /* version + flags */
      pos += 4; /* reference_ID */
      var timescale = dv.getUint32(pos);
      pos += 4;
      if (!timescale) return null;
      var ept, firstOffset;
      if (ver === 0) {
        ept = dv.getUint32(pos); pos += 4;
        firstOffset = dv.getUint32(pos); pos += 4;
      } else {
        ept = dv.getUint32(pos) * 4294967296 + dv.getUint32(pos + 4); pos += 8;
        firstOffset = dv.getUint32(pos) * 4294967296 + dv.getUint32(pos + 4); pos += 8;
      }
      pos += 2; /* reserved */
      var count = dv.getUint16(pos);
      pos += 2;
      var segs = [];
      var curByte = indexEnd + 1 + firstOffset;
      var curTime = ept / timescale;
      var i, refSize, dur;
      for (i = 0; i < count; i++) {
        if (pos + 12 > arrayBuffer.byteLength) break;
        refSize = dv.getUint32(pos) & 0x7fffffff; pos += 4;
        dur = dv.getUint32(pos) / timescale; pos += 4;
        pos += 4; /* SAP */
        segs.push({
          startByte: curByte,
          endByte: curByte + refSize - 1,
          startTime: curTime,
          endTime: curTime + dur
        });
        curByte += refSize;
        curTime += dur;
      }
      return segs.length > 0 ? segs : null;
    } catch (e) {
      return null;
    }
  }

  function findSegmentIndex(segs, timeSec) {
    if (!segs || segs.length === 0) return 0;
    var i;
    for (i = 0; i < segs.length; i++) {
      if (timeSec < segs[i].endTime) return i;
    }
    return segs.length - 1;
  }

  /* ==================== UI PRINCIPAL ==================== */
  function getActiveList() {
    if (state.tab === 'home') return state.homeItems;
    if (state.tab === 'search') return state.searchItems;
    if (state.tab === 'favs') return state.favItems;
    if (state.tab === 'history') return state.histItems;
    return [];
  }

  function getActiveGridEl() {
    if (state.tab === 'home') return elHomeGrid;
    if (state.tab === 'search') return elSearchGrid;
    if (state.tab === 'favs') return elFavsGrid;
    if (state.tab === 'history') return elHistGrid;
    return null;
  }

  function renderVideoGrid(container, items, emptyText) {
    if (!items || items.length === 0) {
      container.innerHTML = '<div class="empty-msg">' + escHtml(emptyText) + '</div>';
      return;
    }
    var html = '';
    var i, v, cls;
    for (i = 0; i < items.length; i++) {
      v = items[i];
      cls = 'video-card focusable' + ((i % COLS === COLS - 1) ? ' last-in-row' : '');
      html += ''
        + '<div class="' + cls + '" data-section="grid" data-index="' + i + '" tabindex="0">'
        + '  <div class="card-thumb">'
        + '    <img src="' + escHtml(v.thumb) + '" alt="">'
        + '    <span class="card-dur">' + escHtml(v.duration || '') + '</span>'
        + '  </div>'
        + '  <div class="card-body">'
        + '    <div class="card-title">' + escHtml(v.title) + '</div>'
        + '    <div class="card-meta">' + escHtml(v.channel || 'YouTube') + (v.views ? (' · ' + escHtml(v.views)) : '') + '</div>'
        + '  </div>'
        + '</div>';
    }
    container.innerHTML = html;

    var cards = container.querySelectorAll('[data-section="grid"]');
    for (i = 0; i < cards.length; i++) {
      (function (idx) {
        cards[idx].onclick = function () {
          state.section = 'grid';
          state.gridIndex = idx;
          updateFocus();
          openYouTubeVideo(items[idx]);
        };
      })(i);
    }
  }

  function renderKeyboard() {
    var html = '';
    var r, c, label, cls;
    var flatIdx = 0;
    for (r = 0; r < KB_ROWS.length; r++) {
      html += '<div class="kb-row">';
      for (c = 0; c < KB_ROWS[r].length; c++) {
        label = KB_ROWS[r][c];
        cls = 'key-btn focusable';
        if (label === 'SPACE') cls += ' key-wide';
        if (label === 'BUSCAR') cls += ' key-go';
        html += '<div class="' + cls + '" data-section="kb" data-keyval="' + label + '" data-kbidx="' + flatIdx + '" tabindex="0">'
          + (label === 'SPACE' ? 'ESPACIO' : (label === 'DEL' ? 'BORRAR' : (label === 'CLR' ? 'LIMPIAR' : label)))
          + '</div>';
        flatIdx++;
      }
      html += '</div>';
    }
    elKbGrid.innerHTML = html;

    var btns = elKbGrid.querySelectorAll('[data-section="kb"]');
    var i;
    for (i = 0; i < btns.length; i++) {
      (function (idx) {
        btns[idx].onclick = function () {
          state.section = 'kb';
          state.kbIndex = idx;
          updateFocus();
          pressVirtualKey(btns[idx].getAttribute('data-keyval'));
        };
      })(i);
    }
  }

  function renderSettings() {
    elPillQuality.innerHTML = 'HD · ' + prefs.quality + 'p';
    elPillSb.innerHTML = 'SponsorBlock ' + (prefs.sponsorBlock ? 'ON' : 'OFF');
    elPillSb.className = prefs.sponsorBlock ? 'side-chip chip-red' : 'side-chip';
    elBtnHudSb.innerHTML = 'SB: ' + (prefs.sponsorBlock ? 'ON' : 'OFF');

    document.getElementById('set-val-quality').innerHTML = prefs.quality + 'p';
    document.getElementById('set-val-sb').innerHTML = prefs.sponsorBlock ? 'Activado' : 'Desactivado';
    document.getElementById('set-val-mode').innerHTML = prefs.playMode === 'dual' ? 'Dual Video+Audio' : 'MSE Inteligente (Seek Total)';

    var mseOk = (typeof window.MediaSource !== 'undefined');
    elDiagBox.innerHTML = ''
      + '<strong>Servidor:</strong> ' + escHtml(window.location.origin) + '<br>'
      + '<strong>Control celular:</strong> ' + escHtml(window.location.origin + '/remote.html') + '<br>'
      + '<strong>MediaSource (MSE):</strong> ' + mseOk + ' | <strong>Resolucion:</strong> ' + window.innerWidth + 'x' + window.innerHeight + '<br>'
      + '<strong>Ultima tecla:</strong> ' + escHtml(state.lastKey);
  }

  function loadCategory(cat) {
    state.activeCat = cat;
    var chips = document.querySelectorAll('[data-section="cats"]');
    var i;
    for (i = 0; i < chips.length; i++) {
      chips[i].className = chips[i].className.replace(/\bactive-chip\b/g, '').replace(/\s+/g, ' ').trim();
      if (chips[i].getAttribute('data-cat') === cat) {
        chips[i].className += ' active-chip';
      }
    }
    elHomeStatus.innerHTML = 'Cargando...';
    apiGet('/api/search?cat=' + encodeURIComponent(cat) + '&limit=15', function (err, data) {
      if (err || !data || !data.ok) {
        elHomeStatus.innerHTML = 'Error: ' + escHtml(err || (data && data.error) || 'red');
        return;
      }
      state.homeItems = data.items || [];
      elHomeStatus.innerHTML = state.homeItems.length + ' videos';
      renderVideoGrid(elHomeGrid, state.homeItems, 'Sin videos encontrados.');
      if (state.tab === 'home' && state.section === 'grid') {
        state.gridIndex = 0;
        updateFocus();
      }
    });
  }

  function runSearch(query) {
    query = (query || '').trim();
    if (!query) return;
    state.searchText = query;
    elSearchText.innerHTML = escHtml(query);
    elSearchStatus.innerHTML = 'Buscando "' + escHtml(query) + '"...';
    apiGet('/api/search?q=' + encodeURIComponent(query) + '&limit=12', function (err, data) {
      if (err || !data || !data.ok) {
        elSearchStatus.innerHTML = 'Error al buscar: ' + escHtml(err || (data && data.error));
        return;
      }
      state.searchItems = data.items || [];
      elSearchStatus.innerHTML = state.searchItems.length + ' resultados para "' + escHtml(query) + '"';
      renderVideoGrid(elSearchGrid, state.searchItems, 'No se encontraron resultados.');
      if (state.tab === 'search' && state.searchItems.length > 0) {
        state.section = 'grid';
        state.gridIndex = 0;
        updateFocus();
      }
    });
  }

  function renderSuggestions() {
    if (!state.suggestItems || state.suggestItems.length === 0) {
      elSuggestRow.innerHTML = '';
      return;
    }
    var html = '', i;
    for (i = 0; i < state.suggestItems.length; i++) {
      html += '<div class="suggest-chip focusable" data-section="suggest" data-sidx="' + i + '" tabindex="0">'
        + escHtml(state.suggestItems[i]) + '</div>';
    }
    elSuggestRow.innerHTML = html;

    var chips = elSuggestRow.querySelectorAll('[data-section="suggest"]');
    for (i = 0; i < chips.length; i++) {
      (function (idx) {
        chips[idx].onclick = function () {
          state.section = 'suggest';
          state.suggestIndex = idx;
          runSearch(state.suggestItems[idx]);
        };
      })(i);
    }
  }

  function fetchSuggestionsNow(q) {
    apiGet('/api/suggest?q=' + encodeURIComponent(q || ''), function (err, data) {
      if (err || !data || !data.ok) return;
      state.suggestItems = data.suggestions || [];
      if (state.suggestIndex >= state.suggestItems.length) state.suggestIndex = 0;
      renderSuggestions();
      if (state.section === 'suggest') updateFocus();
    });
  }

  function scheduleSuggestions(q) {
    if (state.suggestTimer) clearTimeout(state.suggestTimer);
    state.suggestTimer = setTimeout(function () {
      fetchSuggestionsNow(q);
    }, 200);
  }

  function renderRelatedRow() {
    if (!state.relatedItems || state.relatedItems.length === 0) {
      elRelatedRow.innerHTML = '';
      elRelatedHint.innerHTML = 'Sin recomendaciones disponibles';
      return;
    }
    elRelatedHint.innerHTML = state.playerRow === 'related'
      ? 'Izq/Der: elegir · OK: reproducir · Arriba: volver'
      : ('Pulsa Abajo para ver ' + state.relatedItems.length + ' videos recomendados');

    var html = '', i, v;
    for (i = 0; i < state.relatedItems.length; i++) {
      v = state.relatedItems[i];
      html += ''
        + '<div class="rel-card focusable" data-section="player-related" data-ridx="' + i + '" tabindex="0">'
        + '  <div class="rel-thumb">'
        + '    <img src="' + escHtml(v.thumb) + '" alt="">'
        + (v.duration ? ('<span class="card-dur">' + escHtml(v.duration) + '</span>') : '')
        + '  </div>'
        + '  <div class="rel-body">'
        + '    <div class="rel-title">' + escHtml(v.title) + '</div>'
        + '    <div class="rel-chan">' + escHtml(v.channel || 'YouTube') + '</div>'
        + '  </div>'
        + '</div>';
    }
    elRelatedRow.innerHTML = html;

    var cards = elRelatedRow.querySelectorAll('[data-section="player-related"]');
    for (i = 0; i < cards.length; i++) {
      (function (idx) {
        cards[idx].onclick = function () {
          openYouTubeVideo(state.relatedItems[idx]);
        };
      })(i);
    }
  }

  function loadRelatedVideos(videoId) {
    state.relatedItems = [];
    state.relatedIndex = 0;
    elRelatedRow.innerHTML = '';
    elRelatedHint.innerHTML = 'Cargando videos recomendados...';
    apiGet('/api/related?v=' + encodeURIComponent(videoId) + '&limit=10', function (err, data) {
      if (!state.playerOpen || !state.currentVideo || state.currentVideo.id !== videoId) return;
      if (err || !data || !data.ok) {
        elRelatedHint.innerHTML = 'Sin recomendaciones';
        return;
      }
      state.relatedItems = data.items || [];
      renderRelatedRow();
      if (state.playerRow === 'related') updateFocus();
    });
  }

  function pressVirtualKey(val) {
    if (val === 'DEL') state.searchText = state.searchText.slice(0, -1);
    else if (val === 'CLR') state.searchText = '';
    else if (val === 'SPACE') state.searchText += ' ';
    else if (val === 'BUSCAR') { runSearch(state.searchText); return; }
    else state.searchText += val.toLowerCase();
    elSearchText.innerHTML = escHtml(state.searchText);
    scheduleSuggestions(state.searchText);
  }

  function setTab(tabName) {
    state.tab = tabName;
    var tabs = ['home', 'search', 'favs', 'history', 'settings'];
    var i, el;
    for (i = 0; i < tabs.length; i++) {
      el = document.getElementById('view-' + tabs[i]);
      el.className = (tabs[i] === tabName) ? 'view active' : 'view';
    }
    var navs = document.querySelectorAll('[data-section="nav"]');
    for (i = 0; i < navs.length; i++) {
      navs[i].className = navs[i].className.replace(/\bactive-tab\b/g, '').replace(/\s+/g, ' ').trim();
      if (navs[i].getAttribute('data-action') === 'tab-' + tabName) {
        navs[i].className += ' active-tab';
        state.navIndex = i;
      }
    }
    state.gridIndex = 0;
    if (tabName === 'favs') {
      renderVideoGrid(elFavsGrid, state.favItems, 'Aun no tienes favoritos. Abre un video y pulsa Favorito.');
    } else if (tabName === 'history') {
      renderVideoGrid(elHistGrid, state.histItems, 'Aun no has reproducido videos.');
    } else if (tabName === 'search') {
      if (state.suggestItems.length === 0) fetchSuggestionsNow(state.searchText);
    } else if (tabName === 'settings') {
      renderSettings();
    }
  }

  function clearFocus() {
    var all = document.querySelectorAll('.focusable');
    var i;
    for (i = 0; i < all.length; i++) {
      all[i].className = all[i].className.replace(/\bfocused\b/g, '').replace(/\s+/g, ' ').trim();
    }
  }

  function updateFocus() {
    clearFocus();
    if (state.playerOpen) {
      if (state.playerRow === 'related' && state.relatedItems.length > 0) {
        elRelatedDrawer.className = 'related-drawer expanded';
        elRelatedHint.innerHTML = 'Izq/Der: elegir · OK: reproducir · Arriba: volver';
      } else {
        elRelatedDrawer.className = 'related-drawer';
        if (state.relatedItems.length > 0) {
          elRelatedHint.innerHTML = 'Pulsa Abajo para ver ' + state.relatedItems.length + ' videos recomendados';
        }
      }
      if (!state.hudVisible) return;
      if (state.playerRow === 'bar') {
        elScrubberRow.className = 'scrubber-row focusable focused';
        try { elScrubberRow.focus(); } catch (e) {}
      } else if (state.playerRow === 'btns') {
        var pBtns = document.querySelectorAll('[data-section="player-btns"]');
        if (state.playerBtnIndex < 0) state.playerBtnIndex = 0;
        if (state.playerBtnIndex >= pBtns.length) state.playerBtnIndex = pBtns.length - 1;
        if (pBtns[state.playerBtnIndex]) {
          pBtns[state.playerBtnIndex].className += ' focused';
          try { pBtns[state.playerBtnIndex].focus(); } catch (e2) {}
        }
      } else if (state.playerRow === 'related') {
        var rCards = elRelatedRow.querySelectorAll('[data-section="player-related"]');
        if (rCards.length > 0) {
          if (state.relatedIndex < 0) state.relatedIndex = 0;
          if (state.relatedIndex >= rCards.length) state.relatedIndex = rCards.length - 1;
          var rEl = rCards[state.relatedIndex];
          rEl.className += ' focused';
          try {
            rEl.focus();
            elRelatedRow.scrollLeft = Math.max(0, rEl.offsetLeft - 60);
          } catch (eR) {}
        }
      }
      return;
    }

    var nodes, idxKey;
    if (state.section === 'nav') {
      nodes = document.querySelectorAll('[data-section="nav"]'); idxKey = 'navIndex';
    } else if (state.section === 'cats') {
      nodes = document.querySelectorAll('[data-section="cats"]'); idxKey = 'catIndex';
    } else if (state.section === 'suggest') {
      nodes = elSuggestRow.querySelectorAll('[data-section="suggest"]'); idxKey = 'suggestIndex';
    } else if (state.section === 'kb') {
      nodes = elKbGrid.querySelectorAll('[data-section="kb"]'); idxKey = 'kbIndex';
    } else if (state.section === 'settings') {
      nodes = document.querySelectorAll('[data-section="settings"]'); idxKey = 'settingsIndex';
    } else if (state.section === 'grid') {
      var g = getActiveGridEl();
      nodes = g ? g.querySelectorAll('[data-section="grid"]') : [];
      idxKey = 'gridIndex';
    }

    if (!nodes || nodes.length === 0) {
      state.section = 'nav';
      nodes = document.querySelectorAll('[data-section="nav"]');
      idxKey = 'navIndex';
    }

    var idx = state[idxKey] || 0;
    if (idx < 0) idx = 0;
    if (idx >= nodes.length) idx = nodes.length - 1;
    state[idxKey] = idx;
    var el = nodes[idx];
    if (el) {
      el.className += ' focused';
      try {
        el.focus();
        if (state.section === 'grid' && el.scrollIntoView) el.scrollIntoView(false);
      } catch (e3) {}
    }
  }

  /* ==================== HUD RAPIDO + SCRUBBER YOUTUBE TV ==================== */
  function hideHudNow() {
    if (state.hudTimer) { clearTimeout(state.hudTimer); state.hudTimer = null; }
    state.hudVisible = false;
    state.scrubbing = false;
    elHud.className = 'player-hud hidden-hud';
  }

  function showHudTemporary(keepOpen) {
    state.hudVisible = true;
    elHud.className = 'player-hud';
    if (state.hudTimer) { clearTimeout(state.hudTimer); state.hudTimer = null; }
    updateFocus();
    if (!keepOpen && !elVideo.paused && !state.scrubbing && state.playerRow !== 'related') {
      state.hudTimer = setTimeout(function () {
        if (state.playerOpen && !elVideo.paused && !state.scrubbing && state.playerRow !== 'related') {
          hideHudNow();
        }
      }, HUD_AUTO_HIDE_MS);
    }
  }

  function flashCenterBadge(symbol) {
    elCenterBadge.innerHTML = symbol;
    elCenterBadge.className = 'center-badge show';
    if (state.badgeTimer) clearTimeout(state.badgeTimer);
    state.badgeTimer = setTimeout(function () {
      elCenterBadge.className = 'center-badge';
    }, 650);
  }

  function showToast(msg) {
    elSbToast.innerHTML = escHtml(msg);
    elSbToast.className = 'sb-toast show';
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      elSbToast.className = 'sb-toast';
    }, 2800);
  }

  function updateProgressVisual(displayTime) {
    var dur = getDuration();
    var pct = (dur > 0) ? Math.max(0, Math.min(100, (displayTime / dur) * 100)) : 0;
    elProgressFill.style.width = pct + '%';
    elProgressThumb.style.left = pct + '%';
    elSeekTooltip.style.left = Math.max(4, Math.min(96, pct)) + '%';
    elSeekTooltip.innerHTML = formatTime(displayTime);
    elHudTime.innerHTML = formatTime(displayTime) + ' / ' + formatTime(dur);

    if (dur > 0 && elVideo.buffered && elVideo.buffered.length > 0) {
      var cur = elVideo.currentTime || 0;
      var bufEnd = elVideo.buffered.end(elVideo.buffered.length - 1);
      var i;
      for (i = 0; i < elVideo.buffered.length; i++) {
        if (cur >= elVideo.buffered.start(i) - 1 && cur <= elVideo.buffered.end(i) + 1) {
          bufEnd = elVideo.buffered.end(i);
          break;
        }
      }
      elProgressBuf.style.width = Math.min(100, (bufEnd / dur) * 100) + '%';
    }
  }

  function stepScrubber(dir) {
    var dur = getDuration();
    if (!dur) return;
    var now = Date.now();
    if (!state.scrubbing) {
      state.scrubbing = true;
      state.scrubTime = elVideo.currentTime || 0;
      state.scrubStreak = 0;
    }
    if (dir === state.scrubDir && (now - state.scrubLastTs) < 550) {
      state.scrubStreak++;
    } else {
      state.scrubStreak = 1;
    }
    state.scrubDir = dir;
    state.scrubLastTs = now;

    /* Aceleracion progresiva estilo YouTube TV: 10s -> 30s -> 60s -> 120s */
    var step = 10;
    if (state.scrubStreak >= 14) step = 120;
    else if (state.scrubStreak >= 8) step = 60;
    else if (state.scrubStreak >= 4) step = 30;

    state.scrubTime = Math.max(0, Math.min(dur - 1, state.scrubTime + (dir * step)));
    state.playerRow = 'bar';
    showHudTemporary(true);
    updateProgressVisual(state.scrubTime);
    elHudState.innerHTML = 'Saltar a ' + formatTime(state.scrubTime) + ' — Pulsa OK para confirmar';
  }

  function commitScrub() {
    if (!state.scrubbing) return;
    var target = state.scrubTime;
    state.scrubbing = false;
    seekToTime(target);
    showHudTemporary(false);
  }

  function isFavorite(videoId) {
    var i;
    for (i = 0; i < state.favItems.length; i++) {
      if (state.favItems[i].id === videoId) return true;
    }
    return false;
  }

  function toggleFavorite(video) {
    if (!video || !video.id) return;
    var idx = -1, i;
    for (i = 0; i < state.favItems.length; i++) {
      if (state.favItems[i].id === video.id) { idx = i; break; }
    }
    if (idx >= 0) {
      state.favItems.splice(idx, 1);
      showToast('Quitado de Favoritos');
    } else {
      state.favItems.unshift({
        id: video.id,
        title: video.title,
        channel: video.channel || 'YouTube',
        duration: video.duration || '',
        thumb: video.thumb || ('https://i.ytimg.com/vi/' + video.id + '/mqdefault.jpg')
      });
      showToast('Guardado en Favoritos');
    }
    saveJson(STORAGE_FAVS, state.favItems);
    elBtnHudFav.innerHTML = isFavorite(video.id) ? 'Quitar Fav' : 'Favorito';
  }

  function addHistory(video) {
    if (!video || !video.id || video.id === '__test__') return;
    var filtered = [], i;
    for (i = 0; i < state.histItems.length; i++) {
      if (state.histItems[i].id !== video.id) filtered.push(state.histItems[i]);
    }
    filtered.unshift({
      id: video.id,
      title: video.title,
      channel: video.channel || 'YouTube',
      duration: video.duration || '',
      thumb: video.thumb || ('https://i.ytimg.com/vi/' + video.id + '/mqdefault.jpg')
    });
    if (filtered.length > 24) filtered = filtered.slice(0, 24);
    state.histItems = filtered;
    saveJson(STORAGE_HIST, state.histItems);
  }

  function renderSponsorMarks(dur) {
    elProgressMarks.innerHTML = '';
    if (!dur || !prefs.sponsorBlock || !state.sponsorSegments.length) return;
    var html = '', i, s, leftPct, widthPct;
    for (i = 0; i < state.sponsorSegments.length; i++) {
      s = state.sponsorSegments[i];
      leftPct = Math.max(0, Math.min(100, (s.start / dur) * 100));
      widthPct = Math.max(0.6, Math.min(100 - leftPct, ((s.end - s.start) / dur) * 100));
      html += '<div class="sb-mark" style="left:' + leftPct + '%;width:' + widthPct + '%;"></div>';
    }
    elProgressMarks.innerHTML = html;
  }

  /* ==================== MOTOR MSE CON SIDX (SEEK REAL A CUALQUIER MINUTO) ==================== */
  function destroyMse() {
    var s = state.mseSession;
    if (!s) return;
    s.aborted = true;
    if (s.timer) clearInterval(s.timer);
    if (s.vXhr) { try { s.vXhr.abort(); } catch (e) {} }
    if (s.aXhr) { try { s.aXhr.abort(); } catch (e2) {} }
    if (s.objectUrl) { try { URL.revokeObjectURL(s.objectUrl); } catch (e3) {} }
    state.mseSession = null;
  }

  function stopMedia() {
    destroyMse();
    try { elVideo.pause(); elVideo.removeAttribute('src'); elVideo.load(); } catch (e) {}
    try { elAudio.pause(); elAudio.removeAttribute('src'); elAudio.load(); } catch (e2) {}
    state.useDualAudio = false;
  }

  function isTimeBuffered(sb, t) {
    if (!sb || !sb.buffered) return false;
    var i;
    for (i = 0; i < sb.buffered.length; i++) {
      if (t >= sb.buffered.start(i) && t <= sb.buffered.end(i) - 0.5) return true;
    }
    return false;
  }

  function getBufferedAhead(sb, curTime) {
    if (!sb || !sb.buffered || sb.buffered.length === 0) return 0;
    var i, s, e;
    for (i = 0; i < sb.buffered.length; i++) {
      s = sb.buffered.start(i);
      e = sb.buffered.end(i);
      if (curTime >= s - 1 && curTime <= e + 1) {
        return Math.max(0, e - curTime);
      }
    }
    return 0;
  }

  function xhrArrayBuffer(url, onDone, onErr, storeXhr) {
    var xhr = new XMLHttpRequest();
    if (storeXhr) storeXhr(xhr);
    xhr.open('GET', url, true);
    xhr.responseType = 'arraybuffer';
    xhr.timeout = 12000;
    xhr.onload = function () {
      if (xhr.status === 200 || xhr.status === 206) {
        onDone(xhr.response);
      } else {
        onErr('HTTP ' + xhr.status);
      }
    };
    xhr.onerror = function () { onErr('Error red'); };
    xhr.ontimeout = function () { onErr('Timeout'); };
    xhr.send();
  }

  function startMsePlayback(streamData) {
    stopMedia();

    var vTrack = streamData.videoTrack;
    var aTrack = streamData.audioTrack;
    if (!vTrack || !aTrack || typeof window.MediaSource === 'undefined') return false;
    if (!MediaSource.isTypeSupported(vTrack.mimeType) || !MediaSource.isTypeSupported(aTrack.mimeType)) return false;

    var ms = new MediaSource();
    var objUrl = URL.createObjectURL(ms);
    var session = {
      aborted: false,
      ms: ms,
      objectUrl: objUrl,
      streamData: streamData,
      vSb: null,
      aSb: null,
      vSegs: null,
      aSegs: null,
      vSegIdx: 0,
      aSegIdx: 0,
      vInitDone: false,
      aInitDone: false,
      vBusy: false,
      aBusy: false,
      vDone: false,
      aDone: false,
      vXhr: null,
      aXhr: null,
      vPendingParts: null,
      aPendingParts: null,
      startedPlay: false,
      seeking: false,
      pendingSeekTime: null,
      timer: null,
      seekTo: null
    };
    state.mseSession = session;

    elVideo.muted = false;
    elVideo.src = objUrl;
    elHudInfo.innerHTML = vTrack.height + 'p · MSE';
    elHudState.innerHTML = 'Cargando video (' + vTrack.height + 'p)...';

    function maybeEnd() {
      if (session.aborted) return;
      if (session.vDone && session.aDone && ms.readyState === 'open' && !session.vSb.updating && !session.aSb.updating) {
        try { ms.endOfStream(); } catch (e) {}
      }
    }

    function maybeStartPlay() {
      if (session.aborted || session.startedPlay) return;
      if (session.vSegIdx > 0 && session.aSegIdx > 0) {
        session.startedPlay = true;
        var p = elVideo.play();
        if (p && typeof p.catch === 'function') {
          p.catch(function () {
            elHudState.innerHTML = 'Listo — pulsa OK para reproducir';
          });
        }
      }
    }

    function trimBehind(sb) {
      if (!sb || sb.updating || !sb.buffered || sb.buffered.length === 0) return false;
      var cur = elVideo.currentTime || 0;
      var firstStart = sb.buffered.start(0);
      if (cur - firstStart > 45) {
        try { sb.remove(firstStart, cur - 20); return true; } catch (e) {}
      }
      return false;
    }

    /* Descarga un rango arbitrario dividiendolo en <= 1.2 MB si hace falta (compatible Vercel) */
    function fetchRangeChained(baseUrl, startByte, endByte, isVideo, cb) {
      var MAX_PART = 1258291; /* ~1.2 MB */
      var parts = [];
      var cur = startByte;

      function nextPart() {
        if (session.aborted) return;
        var partEnd = Math.min(endByte, cur + MAX_PART - 1);
        xhrArrayBuffer(
          baseUrl + '&start=' + cur + '&end=' + partEnd,
          function (ab) {
            if (session.aborted) return;
            parts.push(new Uint8Array(ab));
            cur += ab.byteLength;
            if (cur <= endByte && ab.byteLength > 0) {
              nextPart();
            } else {
              if (parts.length === 1) {
                cb(null, parts[0]);
              } else {
                var totalLen = 0, i;
                for (i = 0; i < parts.length; i++) totalLen += parts[i].byteLength;
                var merged = new Uint8Array(totalLen);
                var off = 0;
                for (i = 0; i < parts.length; i++) {
                  merged.set(parts[i], off);
                  off += parts[i].byteLength;
                }
                cb(null, merged);
              }
            }
          },
          function (err) { cb(err); },
          function (xhr) { if (isVideo) session.vXhr = xhr; else session.aXhr = xhr; }
        );
      }
      nextPart();
    }

    function loadNextSegment(isVideo) {
      if (session.aborted || session.seeking || ms.readyState !== 'open') return;
      var sb = isVideo ? session.vSb : session.aSb;
      var segs = isVideo ? session.vSegs : session.aSegs;
      if (!sb || sb.updating || !segs) return;
      if (isVideo ? (session.vBusy || session.vDone) : (session.aBusy || session.aDone)) return;
      if (trimBehind(sb)) return;

      var idx = isVideo ? session.vSegIdx : session.aSegIdx;
      if (idx >= segs.length) {
        if (isVideo) session.vDone = true; else session.aDone = true;
        maybeEnd();
        return;
      }

      var seg = segs[idx];
      var baseUrl = isVideo ? streamData.videoUrl : streamData.audioUrl;
      if (isVideo) session.vBusy = true; else session.aBusy = true;

      fetchRangeChained(baseUrl, seg.startByte, seg.endByte, isVideo, function (err, bytes) {
        if (session.aborted || session.seeking) {
          if (isVideo) session.vBusy = false; else session.aBusy = false;
          return;
        }
        if (err || !bytes || bytes.byteLength === 0) {
          if (isVideo) session.vBusy = false; else session.aBusy = false;
          return;
        }
        try {
          sb.appendBuffer(bytes);
          if (isVideo) {
            session.vSegIdx = idx + 1;
            if (session.vSegIdx >= segs.length) session.vDone = true;
          } else {
            session.aSegIdx = idx + 1;
            if (session.aSegIdx >= segs.length) session.aDone = true;
          }
        } catch (e) {
          if (isVideo) session.vBusy = false; else session.aBusy = false;
          trimBehind(sb);
        }
      });
    }

    function pump() {
      if (session.aborted || session.seeking || ms.readyState !== 'open') return;
      if (!session.vInitDone || !session.aInitDone) return;
      var cur = elVideo.currentTime || 0;
      var vAhead = getBufferedAhead(session.vSb, cur);
      var aAhead = getBufferedAhead(session.aSb, cur);
      if (!session.vDone && !session.vBusy && vAhead < 22) loadNextSegment(true);
      if (!session.aDone && !session.aBusy && aAhead < 26) loadNextSegment(false);
    }

    function initTrack(isVideo) {
      var track = isVideo ? vTrack : aTrack;
      var baseUrl = isVideo ? streamData.videoUrl : streamData.audioUrl;
      var sb = isVideo ? session.vSb : session.aSb;
      var initEnd = track.initEnd || 1024;
      var idxStart = track.indexStart || (initEnd + 1);
      var idxEnd = track.indexEnd || (idxStart + 4096);

      if (isVideo) session.vBusy = true; else session.aBusy = true;

      /* Un solo fetch para 0..idxEnd (pesa ~2-3 KB!) */
      xhrArrayBuffer(
        baseUrl + '&start=0&end=' + idxEnd,
        function (ab) {
          if (session.aborted) return;
          var sidxBuf = ab.slice(idxStart, idxEnd + 1);
          var segs = parseSidx(sidxBuf, idxEnd);
          if (!segs) {
            /* Fallback a bloques fijos si algun video raro no trae sidx */
            segs = [];
            var step = isVideo ? 786432 : 196608;
            var pos = initEnd + 1;
            var total = track.size || (pos + step * 40);
            var estDur = (streamData.duration || 300) / Math.max(1, Math.ceil((total - pos) / step));
            var tAcc = 0;
            while (pos < total) {
              segs.push({ startByte: pos, endByte: Math.min(total - 1, pos + step - 1), startTime: tAcc, endTime: tAcc + estDur });
              pos += step;
              tAcc += estDur;
            }
          }
          if (isVideo) session.vSegs = segs; else session.aSegs = segs;

          try {
            sb.appendBuffer(new Uint8Array(ab.slice(0, initEnd + 1)));
            if (isVideo) session.vInitDone = true; else session.aInitDone = true;
          } catch (e) {
            if (isVideo) session.vBusy = false; else session.aBusy = false;
          }
        },
        function (err) {
          if (isVideo) session.vBusy = false; else session.aBusy = false;
          elHudState.innerHTML = 'Error inicializando pista (' + err + ')';
        },
        function (xhr) { if (isVideo) session.vXhr = xhr; else session.aXhr = xhr; }
      );
    }

    /* SEEK REAL A CUALQUIER SEGUNDO DEL VIDEO */
    session.seekTo = function (targetSec) {
      if (session.aborted || !session.vInitDone || !session.aInitDone) return;

      /* Si ya esta en el buffer actual, salto instantaneo sin borrar nada */
      if (isTimeBuffered(session.vSb, targetSec) && isTimeBuffered(session.aSb, targetSec)) {
        elVideo.currentTime = targetSec;
        elHudState.innerHTML = 'Reproduciendo (' + elVideo.videoWidth + 'x' + elVideo.videoHeight + ')';
        return;
      }

      /* Abortar descargas en vuelo y reubicar indices sidx */
      session.seeking = true;
      session.pendingSeekTime = targetSec;
      elHudState.innerHTML = 'Saltando a ' + formatTime(targetSec) + '...';

      if (session.vXhr) { try { session.vXhr.abort(); } catch (e) {} }
      if (session.aXhr) { try { session.aXhr.abort(); } catch (e2) {} }
      session.vBusy = false;
      session.aBusy = false;
      session.vDone = false;
      session.aDone = false;

      var vIdx = findSegmentIndex(session.vSegs, targetSec);
      var aIdx = findSegmentIndex(session.aSegs, targetSec);
      session.vSegIdx = vIdx;
      session.aSegIdx = aIdx;

      function clearBothAndResume() {
        if (session.aborted) return;
        if (session.vSb.updating || session.aSb.updating) {
          setTimeout(clearBothAndResume, 60);
          return;
        }
        try {
          if (session.vSb.buffered.length > 0) {
            session.vSb.remove(0, Math.max(elVideo.duration || 99999, session.vSb.buffered.end(session.vSb.buffered.length - 1) + 1));
          }
        } catch (e3) {}
        try {
          if (session.aSb.buffered.length > 0) {
            session.aSb.remove(0, Math.max(elVideo.duration || 99999, session.aSb.buffered.end(session.aSb.buffered.length - 1) + 1));
          }
        } catch (e4) {}

        function waitClear() {
          if (session.aborted) return;
          if (session.vSb.updating || session.aSb.updating) {
            setTimeout(waitClear, 60);
            return;
          }
          var alignedTime = session.vSegs[vIdx] ? session.vSegs[vIdx].startTime : targetSec;
          elVideo.currentTime = Math.max(alignedTime, targetSec);
          session.seeking = false;
          pump();
        }
        waitClear();
      }
      clearBothAndResume();
    };

    ms.addEventListener('sourceopen', function () {
      if (session.aborted) return;
      try {
        if (streamData.duration > 0) ms.duration = streamData.duration;
        session.vSb = ms.addSourceBuffer(vTrack.mimeType);
        session.aSb = ms.addSourceBuffer(aTrack.mimeType);
      } catch (e) {
        startDualPlayback(streamData);
        return;
      }

      session.vSb.addEventListener('updateend', function () {
        session.vBusy = false;
        maybeStartPlay();
        maybeEnd();
        pump();
      });
      session.aSb.addEventListener('updateend', function () {
        session.aBusy = false;
        maybeStartPlay();
        maybeEnd();
        pump();
      });

      initTrack(true);
      initTrack(false);
      session.timer = setInterval(pump, 500);
    });

    return true;
  }

  function startDualPlayback(streamData) {
    stopMedia();
    elHudInfo.innerHTML = (streamData.videoTrack ? (streamData.videoTrack.height + 'p') : (prefs.quality + 'p')) + ' · Dual';
    elVideo.src = streamData.videoUrl;
    elVideo.load();
    if (streamData.audioUrl) {
      state.useDualAudio = true;
      elVideo.muted = true;
      elAudio.src = streamData.audioUrl;
      elAudio.load();
    } else {
      state.useDualAudio = false;
      elVideo.muted = false;
    }
    var p = elVideo.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function () { elHudState.innerHTML = 'Pulsa OK para reproducir'; });
    }
  }

  function seekToTime(targetSec) {
    var dur = getDuration();
    if (dur > 0) targetSec = Math.max(0, Math.min(dur - 1, targetSec));
    if (state.mseSession && state.mseSession.seekTo) {
      state.mseSession.seekTo(targetSec);
    } else {
      elVideo.currentTime = targetSec;
      if (state.useDualAudio) {
        try { elAudio.currentTime = targetSec; } catch (e) {}
      }
    }
    updateProgressVisual(targetSec);
  }

  function openYouTubeVideo(video) {
    if (!video || !video.id) return;
    state.playerOpen = true;
    state.playerRow = 'bar';
    state.playerBtnIndex = 0;
    state.scrubbing = false;
    state.currentVideo = video;
    state.currentStream = null;
    state.sponsorSegments = [];
    state.lastSkippedIdx = -1;

    elOverlay.className = 'player-overlay open';
    elHudTitle.innerHTML = escHtml(video.title || 'Cargando...');
    elHudChannel.innerHTML = escHtml(video.channel || 'YouTube');
    elHudState.innerHTML = 'Obteniendo stream ' + prefs.quality + 'p...';
    elProgressFill.style.width = '0%';
    elProgressBuf.style.width = '0%';
    elProgressThumb.style.left = '0%';
    elProgressMarks.innerHTML = '';
    elHudTime.innerHTML = '00:00 / 00:00';
    elBtnHudPlay.innerHTML = 'Pausar';
    elBtnHudFav.innerHTML = isFavorite(video.id) ? 'Quitar Fav' : 'Favorito';
    elBtnHudQual.innerHTML = prefs.quality + 'p';
    elBtnHudSb.innerHTML = 'SB: ' + (prefs.sponsorBlock ? 'ON' : 'OFF');
    showHudTemporary(true);

    if (video.id === '__test__') {
      stopMedia();
      elHudChannel.innerHTML = 'Local';
      elHudState.innerHTML = 'Reproduciendo /test.mp4';
      elHudInfo.innerHTML = '720p · Local';
      elVideo.muted = false;
      elVideo.src = '/test.mp4';
      elVideo.load();
      elVideo.play();
      return;
    }

    addHistory(video);
    loadRelatedVideos(video.id);

    apiGet('/api/stream?v=' + encodeURIComponent(video.id) + '&q=' + encodeURIComponent(prefs.quality), function (err, data) {
      if (!state.playerOpen || !state.currentVideo || state.currentVideo.id !== video.id) return;
      if (err || !data || !data.ok) {
        elHudState.innerHTML = 'Error: ' + escHtml(err || (data && data.error) || 'desconocido');
        showHudTemporary(true);
        return;
      }
      state.currentStream = data;
      state.sponsorSegments = data.sponsorSegments || [];
      if (data.title) { video.title = data.title; elHudTitle.innerHTML = escHtml(data.title); }
      if (data.channel) { video.channel = data.channel; elHudChannel.innerHTML = escHtml(data.channel); }
      renderSponsorMarks(data.duration);

      if (data.mode === 'muxed') {
        stopMedia();
        elHudInfo.innerHTML = 'MP4 Directo';
        elVideo.muted = false;
        elVideo.src = data.videoUrl;
        elVideo.load();
        elVideo.play();
        return;
      }

      if (prefs.playMode !== 'dual') {
        if (startMsePlayback(data)) return;
      }
      startDualPlayback(data);
    });
  }

  function closePlayer() {
    state.playerOpen = false;
    state.scrubbing = false;
    elOverlay.className = 'player-overlay';
    stopMedia();
    if (state.hudTimer) { clearTimeout(state.hudTimer); state.hudTimer = null; }
    updateFocus();
  }

  function togglePlay() {
    if (elVideo.paused) {
      elVideo.play();
      if (state.useDualAudio) {
        try { elAudio.currentTime = elVideo.currentTime; elAudio.play(); } catch (e) {}
      }
      elBtnHudPlay.innerHTML = 'Pausar';
      flashCenterBadge('&#9654;');
      showHudTemporary(false);
    } else {
      elVideo.pause();
      if (state.useDualAudio) {
        try { elAudio.pause(); } catch (e2) {}
      }
      elBtnHudPlay.innerHTML = 'Reproducir';
      flashCenterBadge('&#10074;&#10074;');
      showHudTemporary(true);
    }
  }

  function cycleQuality(reopenPlayer) {
    prefs.quality = prefs.quality === '720' ? '480' : (prefs.quality === '480' ? '360' : '720');
    saveJson(STORAGE_PREFS, prefs);
    renderSettings();
    if (reopenPlayer && state.playerOpen && state.currentVideo) {
      openYouTubeVideo(state.currentVideo);
    }
  }

  function handleAction() {
    if (state.playerOpen) {
      if (state.playerRow === 'bar') {
        if (state.scrubbing) {
          commitScrub();
        } else {
          togglePlay();
        }
        return;
      }
      if (state.playerRow === 'related') {
        if (state.relatedItems[state.relatedIndex]) {
          openYouTubeVideo(state.relatedItems[state.relatedIndex]);
        }
        return;
      }
      var pBtns = document.querySelectorAll('[data-section="player-btns"]');
      var pAct = pBtns[state.playerBtnIndex].getAttribute('data-action');
      if (pAct === 'toggle-play') togglePlay();
      else if (pAct === 'toggle-fav') { toggleFavorite(state.currentVideo); showHudTemporary(false); }
      else if (pAct === 'switch-quality') cycleQuality(true);
      else if (pAct === 'toggle-sb-live') {
        prefs.sponsorBlock = !prefs.sponsorBlock;
        saveJson(STORAGE_PREFS, prefs);
        renderSettings();
        renderSponsorMarks(getDuration());
        showToast('SponsorBlock: ' + (prefs.sponsorBlock ? 'Activado' : 'Desactivado'));
        showHudTemporary(false);
      } else if (pAct === 'close-player') closePlayer();
      return;
    }

    if (state.section === 'nav') {
      var navs = document.querySelectorAll('[data-section="nav"]');
      var nAct = navs[state.navIndex].getAttribute('data-action');
      setTab(nAct.replace('tab-', ''));
      updateFocus();
      return;
    }
    if (state.section === 'cats') {
      var chips = document.querySelectorAll('[data-section="cats"]');
      loadCategory(chips[state.catIndex].getAttribute('data-cat'));
      return;
    }
    if (state.section === 'suggest') {
      if (state.suggestItems[state.suggestIndex]) {
        runSearch(state.suggestItems[state.suggestIndex]);
      }
      return;
    }
    if (state.section === 'kb') {
      var kBtns = elKbGrid.querySelectorAll('[data-section="kb"]');
      pressVirtualKey(kBtns[state.kbIndex].getAttribute('data-keyval'));
      return;
    }
    if (state.section === 'grid') {
      var items = getActiveList();
      if (items[state.gridIndex]) openYouTubeVideo(items[state.gridIndex]);
      return;
    }
    if (state.section === 'settings') {
      var sRows = document.querySelectorAll('[data-section="settings"]');
      var sAct = sRows[state.settingsIndex].getAttribute('data-action');
      if (sAct === 'cycle-quality') cycleQuality(false);
      else if (sAct === 'toggle-sb') { prefs.sponsorBlock = !prefs.sponsorBlock; saveJson(STORAGE_PREFS, prefs); renderSettings(); }
      else if (sAct === 'cycle-mode') { prefs.playMode = prefs.playMode === 'mse' ? 'dual' : 'mse'; saveJson(STORAGE_PREFS, prefs); renderSettings(); }
      else if (sAct === 'play-test-mp4') openYouTubeVideo({ id: '__test__', title: 'Video local (/test.mp4)' });
      else if (sAct === 'clear-history') { state.histItems = []; saveJson(STORAGE_HIST, []); elPillKey.innerHTML = 'Historial borrado'; }
    }
  }

  function moveKbVertical(deltaRow) {
    var r, acc = 0, curRow = 0, curCol = 0;
    for (r = 0; r < KB_ROWS.length; r++) {
      if (state.kbIndex < acc + KB_ROWS[r].length) { curRow = r; curCol = state.kbIndex - acc; break; }
      acc += KB_ROWS[r].length;
    }
    var targetRow = curRow + deltaRow;
    if (targetRow < 0) {
      if (state.suggestItems.length > 0) {
        state.section = 'suggest';
        state.suggestIndex = 0;
      }
      return;
    }
    if (targetRow >= KB_ROWS.length) {
      if (state.searchItems.length > 0) { state.section = 'grid'; state.gridIndex = 0; }
      return;
    }
    var newAcc = 0;
    for (r = 0; r < targetRow; r++) newAcc += KB_ROWS[r].length;
    state.kbIndex = newAcc + Math.min(curCol, KB_ROWS[targetRow].length - 1);
  }

  function getKbCol() {
    var r, acc = 0;
    for (r = 0; r < KB_ROWS.length; r++) {
      if (state.kbIndex < acc + KB_ROWS[r].length) return state.kbIndex - acc;
      acc += KB_ROWS[r].length;
    }
    return 0;
  }

  function onKeyDown(e) {
    var code = e.keyCode || e.which || 0;
    state.lastKey = (e.key || 'code') + ' (' + code + ')';
    if (elPillKey) elPillKey.innerHTML = 'Ultima tecla: ' + state.lastKey;

    var isBack = (code === 8 || code === 27 || code === 461 || code === 10009 || code === 166);
    var isOk = (code === 13);
    var isLeft = (code === 37);
    var isUp = (code === 38);
    var isRight = (code === 39);
    var isDown = (code === 40);
    var isPlayPause = (code === 179 || code === 415 || code === 19 || code === 32);

    if (state.playerOpen) {
      if (isBack || code === 413) {
        e.preventDefault();
        if (state.scrubbing) {
          state.scrubbing = false;
          updateProgressVisual(elVideo.currentTime || 0);
          showHudTemporary(false);
        } else if (state.playerRow === 'related') {
          state.playerRow = 'btns';
          showHudTemporary(false);
        } else {
          closePlayer();
        }
        return;
      }
      if (isPlayPause) { e.preventDefault(); togglePlay(); return; }
      if (code === 412) { e.preventDefault(); stepScrubber(-1); return; }
      if (code === 417) { e.preventDefault(); stepScrubber(1); return; }

      /* Si el HUD esta oculto: */
      if (!state.hudVisible) {
        if (isLeft) { e.preventDefault(); stepScrubber(-1); return; }
        if (isRight) { e.preventDefault(); stepScrubber(1); return; }
        if (isOk) { e.preventDefault(); togglePlay(); return; }
        if (isDown || isUp) {
          e.preventDefault();
          state.playerRow = isDown ? 'btns' : 'bar';
          showHudTemporary(false);
          return;
        }
        return;
      }

      /* HUD visible */
      if (state.playerRow === 'bar') {
        if (isLeft) { e.preventDefault(); stepScrubber(-1); return; }
        if (isRight) { e.preventDefault(); stepScrubber(1); return; }
        if (isOk) { e.preventDefault(); handleAction(); return; }
        if (isDown) {
          e.preventDefault();
          state.scrubbing = false;
          state.playerRow = 'btns';
          showHudTemporary(false);
          return;
        }
        if (isUp) {
          e.preventDefault();
          if (!elVideo.paused) hideHudNow();
          return;
        }
      } else if (state.playerRow === 'btns') {
        if (isLeft) {
          e.preventDefault();
          state.playerBtnIndex = Math.max(0, state.playerBtnIndex - 1);
          showHudTemporary(false);
          return;
        }
        if (isRight) {
          e.preventDefault();
          state.playerBtnIndex = Math.min(4, state.playerBtnIndex + 1);
          showHudTemporary(false);
          return;
        }
        if (isUp) {
          e.preventDefault();
          state.playerRow = 'bar';
          showHudTemporary(false);
          return;
        }
        if (isDown) {
          e.preventDefault();
          if (state.relatedItems.length > 0) {
            state.playerRow = 'related';
            showHudTemporary(true);
          }
          return;
        }
        if (isOk) { e.preventDefault(); handleAction(); return; }
      } else if (state.playerRow === 'related') {
        if (isLeft) {
          e.preventDefault();
          state.relatedIndex = Math.max(0, state.relatedIndex - 1);
          updateFocus();
          return;
        }
        if (isRight) {
          e.preventDefault();
          state.relatedIndex = Math.min(state.relatedItems.length - 1, state.relatedIndex + 1);
          updateFocus();
          return;
        }
        if (isUp) {
          e.preventDefault();
          state.playerRow = 'btns';
          showHudTemporary(false);
          return;
        }
        if (isOk) { e.preventDefault(); handleAction(); return; }
      }
      return;
    }

    if (isLeft || isRight || isUp || isDown || isOk || isBack) e.preventDefault();

    if (isBack) {
      if (state.section !== 'nav') { state.section = 'nav'; updateFocus(); }
      return;
    }

    if (state.section === 'nav') {
      if (isUp && state.navIndex > 0) { state.navIndex--; handleAction(); }
      else if (isDown && state.navIndex < 4) { state.navIndex++; handleAction(); }
      else if (isRight || isOk) {
        if (state.tab === 'home') state.section = state.homeItems.length > 0 ? 'grid' : 'cats';
        else if (state.tab === 'search') state.section = 'kb';
        else if (state.tab === 'settings') state.section = 'settings';
        else if (getActiveList().length > 0) state.section = 'grid';
        updateFocus();
      }
      return;
    }

    if (state.section === 'cats') {
      if (isLeft) { if (state.catIndex > 0) state.catIndex--; else state.section = 'nav'; }
      else if (isRight && state.catIndex < 4) state.catIndex++;
      else if (isDown && state.homeItems.length > 0) { state.section = 'grid'; state.gridIndex = 0; }
      else if (isOk) { handleAction(); return; }
      updateFocus();
      return;
    }

    if (state.section === 'suggest') {
      if (isLeft) {
        if (state.suggestIndex > 0) state.suggestIndex--;
        else state.section = 'nav';
      } else if (isRight && state.suggestIndex < state.suggestItems.length - 1) {
        state.suggestIndex++;
      } else if (isDown) {
        state.section = 'kb';
      } else if (isOk) {
        handleAction();
        return;
      }
      updateFocus();
      return;
    }

    if (state.section === 'kb') {
      var totalKb = elKbGrid.querySelectorAll('[data-section="kb"]').length;
      if (isLeft) { if (getKbCol() === 0) state.section = 'nav'; else if (state.kbIndex > 0) state.kbIndex--; }
      else if (isRight && state.kbIndex < totalKb - 1) state.kbIndex++;
      else if (isUp) moveKbVertical(-1);
      else if (isDown) moveKbVertical(1);
      else if (isOk) { handleAction(); return; }
      updateFocus();
      return;
    }

    if (state.section === 'grid') {
      var total = getActiveList().length;
      if (isLeft) { if (state.gridIndex % COLS === 0) state.section = 'nav'; else state.gridIndex--; }
      else if (isRight && state.gridIndex < total - 1) state.gridIndex++;
      else if (isUp) {
        if (state.gridIndex >= COLS) state.gridIndex -= COLS;
        else if (state.tab === 'home') state.section = 'cats';
        else if (state.tab === 'search') state.section = 'kb';
        else state.section = 'nav';
      } else if (isDown && state.gridIndex + COLS < total) state.gridIndex += COLS;
      else if (isOk) { handleAction(); return; }
      updateFocus();
      return;
    }

    if (state.section === 'settings') {
      var sCount = document.querySelectorAll('[data-section="settings"]').length;
      if (isLeft) state.section = 'nav';
      else if (isUp && state.settingsIndex > 0) state.settingsIndex--;
      else if (isDown && state.settingsIndex < sCount - 1) state.settingsIndex++;
      else if (isOk) { handleAction(); return; }
      updateFocus();
    }
  }

  /* Eventos del video */
  elVideo.addEventListener('playing', function () {
    elHudState.innerHTML = (elVideo.videoWidth ? (elVideo.videoWidth + 'x' + elVideo.videoHeight) : 'En reproduccion');
    elBtnHudPlay.innerHTML = 'Pausar';
    if (state.useDualAudio) {
      try {
        if (Math.abs((elAudio.currentTime || 0) - (elVideo.currentTime || 0)) > 0.35) elAudio.currentTime = elVideo.currentTime;
        elAudio.play();
      } catch (e) {}
    }
    /* Ocultar el HUD rapidamente al comenzar a reproducir */
    if (state.hudVisible && !state.scrubbing) {
      showHudTemporary(false);
    }
  });

  elVideo.addEventListener('pause', function () {
    elHudState.innerHTML = 'En pausa';
    elBtnHudPlay.innerHTML = 'Reproducir';
    if (state.useDualAudio) { try { elAudio.pause(); } catch (e) {} }
    showHudTemporary(true);
  });

  elVideo.addEventListener('waiting', function () {
    elHudState.innerHTML = 'Cargando...';
    if (state.useDualAudio) { try { elAudio.pause(); } catch (e) {} }
  });

  elVideo.addEventListener('ended', function () {
    elHudState.innerHTML = state.relatedItems.length > 0
      ? 'Video finalizado — elige un recomendado abajo'
      : 'Video finalizado — pulsa Volver para salir';
    if (state.useDualAudio) { try { elAudio.pause(); } catch (e) {} }
    if (state.relatedItems.length > 0) {
      state.playerRow = 'related';
      state.relatedIndex = 0;
    }
    showHudTemporary(true);
  });

  elVideo.addEventListener('error', function () {
    var code = elVideo.error ? elVideo.error.code : '?';
    elHudState.innerHTML = 'Error de video (' + code + '). Prueba cambiar a 480p/360p.';
    showHudTemporary(true);
  });

  elVideo.addEventListener('timeupdate', function () {
    var cur = elVideo.currentTime || 0;
    if (!state.scrubbing) {
      updateProgressVisual(cur);
    }

    if (state.useDualAudio && !elVideo.paused && !elAudio.paused) {
      if (Math.abs((elAudio.currentTime || 0) - cur) > 0.5) {
        try { elAudio.currentTime = cur; } catch (e) {}
      }
    }

    if (prefs.sponsorBlock && state.sponsorSegments.length > 0 && !state.scrubbing) {
      var i, seg;
      for (i = 0; i < state.sponsorSegments.length; i++) {
        seg = state.sponsorSegments[i];
        if (i !== state.lastSkippedIdx && cur >= seg.start && cur < seg.end - 0.5) {
          state.lastSkippedIdx = i;
          seekToTime(seg.end);
          showToast('SponsorBlock: saltado (' + seg.category + ')');
          break;
        }
      }
    }
  });

  function pollRemote() {
    apiGet('/api/remote', function (err, data) {
      if (err || !data || !data.ok || !data.event) return;
      var ev = data.event;
      if (ev.seq && ev.seq > state.remoteSeq) {
        var firstSync = (state.remoteSeq === 0);
        state.remoteSeq = ev.seq;
        if (firstSync) return;
        if (ev.type === 'search' && ev.payload) {
          if (state.playerOpen) closePlayer();
          setTab('search');
          runSearch(ev.payload);
        } else if (ev.type === 'play' && ev.payload) {
          openYouTubeVideo({ id: ev.payload, title: 'Video desde celular' });
        } else if (ev.type === 'control' && state.playerOpen) {
          if (ev.payload === 'toggle') togglePlay();
          else if (ev.payload === 'back') seekToTime((elVideo.currentTime || 0) - 10);
          else if (ev.payload === 'fwd') seekToTime((elVideo.currentTime || 0) + 10);
          else if (ev.payload === 'close') closePlayer();
        }
      }
    });
  }

  function bindStaticClicks() {
    var i;
    var navs = document.querySelectorAll('[data-section="nav"]');
    for (i = 0; i < navs.length; i++) {
      (function (idx) {
        navs[idx].onclick = function () { state.section = 'nav'; state.navIndex = idx; handleAction(); };
      })(i);
    }
    var chips = document.querySelectorAll('[data-section="cats"]');
    for (i = 0; i < chips.length; i++) {
      (function (idx) {
        chips[idx].onclick = function () { state.section = 'cats'; state.catIndex = idx; handleAction(); };
      })(i);
    }
    var sRows = document.querySelectorAll('[data-section="settings"]');
    for (i = 0; i < sRows.length; i++) {
      (function (idx) {
        sRows[idx].onclick = function () { state.section = 'settings'; state.settingsIndex = idx; handleAction(); };
      })(i);
    }
    var pBtns = document.querySelectorAll('[data-section="player-btns"]');
    for (i = 0; i < pBtns.length; i++) {
      (function (idx) {
        pBtns[idx].onclick = function () { state.playerRow = 'btns'; state.playerBtnIndex = idx; handleAction(); };
      })(i);
    }
    /* Click directo en la barra de progreso (por si usa puntero/mouse) */
    elScrubberRow.onclick = function (ev) {
      var rect = elScrubberRow.getBoundingClientRect();
      var dur = getDuration();
      if (rect.width > 0 && dur > 0) {
        var pct = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
        seekToTime(pct * dur);
        showHudTemporary(false);
      }
    };
  }

  function init() {
    var remoteUrl = window.location.origin + '/remote.html';
    elRemoteTip.innerHTML = 'Celular: ' + escHtml(remoteUrl);
    elFooterRemote.innerHTML = escHtml(remoteUrl);
    renderKeyboard();
    renderSettings();
    bindStaticClicks();
    setTab('home');
    state.section = 'cats';
    updateFocus();
    loadCategory('inicio');
    document.addEventListener('keydown', onKeyDown, false);
    setInterval(pollRemote, 2500);
  }

  init();
})();
