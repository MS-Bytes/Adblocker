/* AdBlocker — background (Chrome service worker / Firefox event page) */
'use strict';

const api = globalThis.browser ?? globalThis.chrome;
const CATEGORIES = ['ads', 'privacy', 'annoyances'];
const WHITELIST_RULE_ID = 1;
const DEFAULTS = {
  paused: false,
  categories: { ads: true, privacy: true, annoyances: true, youtube: true },
  whitelist: [],
  custom: {}, // host -> [selectors] added with the element picker
};

// ---------------- settings ----------------
async function getSettings() {
  const s = await api.storage.local.get(['paused', 'categories', 'whitelist', 'custom']);
  return {
    paused: s.paused ?? DEFAULTS.paused,
    categories: { ...DEFAULTS.categories, ...(s.categories || {}) },
    whitelist: Array.isArray(s.whitelist) ? s.whitelist : [],
    custom: s.custom && typeof s.custom === 'object' ? s.custom : {},
  };
}

function normalizeHost(h) {
  return String(h || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '').replace(/^www\./, '');
}

function hostChain(host) {
  const parts = host.split('.');
  const out = [];
  for (let i = 0; i < parts.length - 1; i++) out.push(parts.slice(i).join('.'));
  // "entity" matches like google.* (EasyList syntax)
  const ent = [];
  for (const h of out) {
    const p = h.split('.');
    for (let k = 1; k <= 2 && k < p.length; k++) ent.push(p.slice(0, p.length - k).join('.') + '.*');
  }
  return out.concat(ent);
}

function isWhitelisted(host, whitelist) {
  if (!host) return false;
  host = host.toLowerCase();
  return whitelist.some((w) => host === w || host.endsWith('.' + w));
}

// ---------------- apply settings ----------------
let applying = Promise.resolve();
function applySettings() {
  applying = applying.then(doApply, doApply);
  return applying;
}

async function doApply() {
  const s = await getSettings();

  // 1) network rulesets
  const enable = [], disable = [];
  for (const c of CATEGORIES) ((!s.paused && s.categories[c]) ? enable : disable).push(c);
  await api.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: enable, disableRulesetIds: disable });

  // 2) whitelist -> allowAllRequests dynamic rule
  const addRules = [];
  if (s.whitelist.length) {
    addRules.push({
      id: WHITELIST_RULE_ID,
      priority: 1000,
      action: { type: 'allowAllRequests' },
      condition: { requestDomains: s.whitelist, resourceTypes: ['main_frame', 'sub_frame'] },
    });
  }
  const existing = await api.declarativeNetRequest.getDynamicRules();
  await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds: existing.map((r) => r.id), addRules });

  // 3) content scripts (generic CSS + YouTube)
  await registerContentScripts(s);

  // 4) badge
  try {
    if (api.declarativeNetRequest.setExtensionActionOptions) {
      await api.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: !s.paused });
    }
  } catch (_) { /* not supported */ }
  await api.action.setBadgeBackgroundColor({ color: s.paused ? '#9aa3af' : '#e11d48' });
  try { await api.action.setBadgeTextColor?.({ color: '#ffffff' }); } catch (_) {}
  await api.action.setBadgeText({ text: s.paused ? 'off' : '' });
}

function excludePatterns(domains) {
  const out = [];
  for (const d of domains) {
    if (!/^[a-z0-9.-]+$/.test(d)) continue;
    out.push(`*://*.${d}/*`);
  }
  return out;
}

async function registerContentScripts(s) {
  const old = await api.scripting.getRegisteredContentScripts();
  if (old.length) await api.scripting.unregisterContentScripts({ ids: old.map((x) => x.id) });
  if (s.paused) return;

  const scripts = [];
  for (const c of CATEGORIES) {
    if (!s.categories[c]) continue;
    const data = await loadCosmetic(c);
    scripts.push({
      id: `generic-${c}`,
      css: [`cosmetic/${c}.css`],
      matches: ['http://*/*', 'https://*/*'],
      excludeMatches: excludePatterns([...s.whitelist, ...data.noGeneric, ...data.noCosmetic]),
      allFrames: true,
      runAt: 'document_start',
    });
  }
  if (s.categories.youtube) {
    const yt = ['*://*.youtube.com/*', '*://*.youtube-nocookie.com/*'];
    const ex = excludePatterns(s.whitelist);
    scripts.push({
      id: 'youtube-main', js: ['content/youtube-main.js'], matches: yt, excludeMatches: ex,
      allFrames: true, runAt: 'document_start', world: 'MAIN',
    });
    scripts.push({
      id: 'youtube', js: ['content/youtube.js'], css: ['content/youtube.css'], matches: yt,
      excludeMatches: ex, allFrames: true, runAt: 'document_start',
    });
  }
  // Remove empty excludeMatches (Firefox dislikes empty arrays on some versions)
  for (const sc of scripts) if (!sc.excludeMatches?.length) delete sc.excludeMatches;
  try {
    await api.scripting.registerContentScripts(scripts);
  } catch (e) {
    // Older Firefox: no "world" support -> register YouTube main-world script without it is unsafe; skip it
    console.warn('registerContentScripts failed, retrying without main-world script', e);
    await api.scripting.registerContentScripts(scripts.filter((x) => x.world !== 'MAIN'));
  }
}

// ---------------- site-specific cosmetic filtering ----------------
const cosmeticCache = {};
async function loadCosmetic(cat) {
  if (!cosmeticCache[cat]) {
    cosmeticCache[cat] = fetch(api.runtime.getURL(`cosmetic/${cat}.json`)).then((r) => r.json()).then((d) => {
      d.noGenericSet = new Set(d.noGeneric);
      d.noCosmeticSet = new Set(d.noCosmetic);
      return d;
    });
  }
  return cosmeticCache[cat];
}

async function cssForHost(host, s) {
  const chain = hostChain(host);
  const selectors = new Set();
  for (const c of CATEGORIES) {
    if (!s.categories[c]) continue;
    const d = await loadCosmetic(c);
    if (chain.some((h) => d.noCosmeticSet.has(h))) continue;
    const unhide = new Set();
    for (const h of chain) (d.unhide[h] || []).forEach((x) => unhide.add(x));
    for (const h of chain) for (const i of d.hide[h] || []) {
      const sel = d.selectors[i];
      if (!unhide.has(sel)) selectors.add(sel);
    }
    if (!chain.some((h) => d.noGenericSet.has(h))) {
      for (const [sel, except] of d.genericLimited) {
        if (!except.some((e) => chain.includes(e)) && !unhide.has(sel)) selectors.add(sel);
      }
    }
  }
  for (const h of chain) for (const sel of s.custom[h] || []) selectors.add(sel);
  if (!selectors.size) return '';
  // one rule per selector so an unsupported selector never breaks the others
  return [...selectors].map((x) => `${x}{display:none!important}`).join('\n');
}

const topHostByTab = new Map();
async function topHost(tabId, frameId, frameUrl) {
  if (frameId === 0) return hostOf(frameUrl);
  if (topHostByTab.has(tabId)) return topHostByTab.get(tabId);
  try { const t = await api.tabs.get(tabId); return hostOf(t.url); } catch { return ''; }
}
function hostOf(u) { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } }

async function injectCosmetic(details) {
  const { tabId, frameId, url } = details;
  if (tabId < 0 || !/^https?:/.test(url)) return;
  if (frameId === 0) topHostByTab.set(tabId, hostOf(url));
  const s = await getSettings();
  if (s.paused) return;
  const top = await topHost(tabId, frameId, url);
  if (isWhitelisted(top, s.whitelist) || isWhitelisted(hostOf(url), s.whitelist)) return;
  const css = await cssForHost(hostOf(url), s);
  if (!css) return;
  try {
    await api.scripting.insertCSS({ target: { tabId, frameIds: [frameId] }, css, origin: 'USER' });
  } catch (_) { /* frame gone or not injectable */ }
}

api.webNavigation.onCommitted.addListener(injectCosmetic);
api.tabs.onRemoved.addListener((tabId) => topHostByTab.delete(tabId));

// ---------------- messages (popup / options / picker) ----------------
async function blockedCount(tabId) {
  try {
    const res = await api.declarativeNetRequest.getMatchedRules({ tabId });
    return res.rulesMatchedInfo.filter((m) => m.rule.rulesetId !== '_dynamic').length;
  } catch (e) {
    try {
      const t = await api.action.getBadgeText({ tabId });
      const n = parseInt(t, 10);
      return Number.isFinite(n) ? n : null;
    } catch { return null; }
  }
}

async function ruleCounts() {
  const res = await fetch(api.runtime.getURL('rules/stats.json'));
  return res.json();
}

async function handleMessage(msg, sender) {
  const s = await getSettings();
  switch (msg?.type) {
    case 'getState': {
      const host = normalizeHost(msg.host || '');
      return {
        settings: s,
        host,
        whitelisted: isWhitelisted(host, s.whitelist),
        blocked: msg.tabId != null ? await blockedCount(msg.tabId) : null,
        stats: await ruleCounts(),
        version: api.runtime.getManifest().version,
      };
    }
    case 'setPaused':
      await api.storage.local.set({ paused: !!msg.value });
      await applySettings();
      return { ok: true };
    case 'setCategory': {
      const categories = { ...s.categories, [msg.category]: !!msg.value };
      await api.storage.local.set({ categories });
      await applySettings();
      return { ok: true };
    }
    case 'setWhitelisted': {
      const host = normalizeHost(msg.host);
      if (!host) return { ok: false };
      let wl = s.whitelist.filter((w) => w !== host && !(host.endsWith('.' + w) && !msg.value));
      if (msg.value) wl.push(host);
      wl = [...new Set(wl)].sort();
      await api.storage.local.set({ whitelist: wl });
      await applySettings();
      return { ok: true, whitelist: wl };
    }
    case 'setWhitelist': {
      const wl = [...new Set((msg.list || []).map(normalizeHost).filter((h) => /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(h)))].sort();
      await api.storage.local.set({ whitelist: wl });
      await applySettings();
      return { ok: true, whitelist: wl };
    }
    case 'addCustom': {
      const host = normalizeHost(msg.host);
      const sel = String(msg.selector || '').trim();
      if (!host || !sel) return { ok: false };
      const custom = { ...s.custom };
      custom[host] = [...new Set([...(custom[host] || []), sel])];
      await api.storage.local.set({ custom });
      if (sender?.tab?.id != null) {
        try {
          await api.scripting.insertCSS({ target: { tabId: sender.tab.id, allFrames: true }, css: `${sel}{display:none!important}`, origin: 'USER' });
        } catch (_) {}
      }
      return { ok: true };
    }
    case 'removeCustom': {
      const custom = { ...s.custom };
      if (msg.selector == null) delete custom[msg.host];
      else {
        custom[msg.host] = (custom[msg.host] || []).filter((x) => x !== msg.selector);
        if (!custom[msg.host].length) delete custom[msg.host];
      }
      await api.storage.local.set({ custom });
      return { ok: true, custom };
    }
    case 'startPicker': {
      await api.scripting.executeScript({ target: { tabId: msg.tabId }, files: ['content/picker.js'] });
      return { ok: true };
    }
    case 'resetAll':
      await api.storage.local.clear();
      await applySettings();
      return { ok: true };
    default:
      return { ok: false, error: 'unknown message' };
  }
}

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
  return true;
});

// ---------------- lifecycle ----------------
api.runtime.onInstalled.addListener(async (details) => {
  await applySettings();
  if (details.reason === 'install') {
    api.tabs.create({ url: api.runtime.getURL('options/options.html#welcome') });
  }
});
api.runtime.onStartup.addListener(() => applySettings());
