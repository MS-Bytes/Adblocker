/* AdBlocker — YouTube (page world): removes ad data from player responses before the player sees it */
(() => {
  'use strict';
  if (window.__adblockerYT) return;
  window.__adblockerYT = true;

  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams', 'adBreakParams'];

  function prune(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 3) return obj;
    try {
      for (const k of AD_KEYS) if (k in obj) delete obj[k];
      if (obj.playerResponse && typeof obj.playerResponse === 'object') prune(obj.playerResponse, depth + 1);
      if (Array.isArray(obj)) obj.forEach((x) => prune(x, depth + 1));
      else if (obj.response && typeof obj.response === 'object') prune(obj.response, depth + 1);
    } catch (_) { /* never break the page */ }
    return obj;
  }

  const looksLikeAdPayload = (o) => o && typeof o === 'object' &&
    (AD_KEYS.some((k) => k in o) || (o.playerResponse && typeof o.playerResponse === 'object') ||
     (Array.isArray(o) && o.some((x) => x && typeof x === 'object' && x.playerResponse)));

  // JSON.parse
  const origParse = JSON.parse;
  const parseWrapper = function (...args) {
    const out = origParse.apply(this, args);
    return looksLikeAdPayload(out) ? prune(out) : out;
  };
  Object.defineProperty(parseWrapper, 'name', { value: 'parse' });
  parseWrapper.toString = () => origParse.toString();
  JSON.parse = parseWrapper;

  // Response.json (fetch)
  const origJson = Response.prototype.json;
  Response.prototype.json = function (...args) {
    return origJson.apply(this, args).then((o) => (looksLikeAdPayload(o) ? prune(o) : o));
  };

  // Inline globals set by the page HTML
  for (const name of ['ytInitialPlayerResponse', 'playerResponse']) {
    let value;
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        get() { return value; },
        set(v) { value = prune(v); },
      });
    } catch (_) {}
  }

  // ytcfg / ytplayer config objects
  let ytplayerVal = window.ytplayer;
  try {
    Object.defineProperty(window, 'ytplayer', {
      configurable: true,
      get() { return ytplayerVal; },
      set(v) {
        ytplayerVal = v;
        try { if (v?.config?.args?.raw_player_response) prune(v.config.args.raw_player_response); } catch (_) {}
      },
    });
  } catch (_) {}
})();
