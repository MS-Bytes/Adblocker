'use strict';
const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);
const send = (msg) => api.runtime.sendMessage(msg);

let tab = null;
let state = null;

const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString());

function hostOf(u) {
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.hostname.replace(/^www\./, '') : ''; } catch { return ''; }
}

async function load() {
  [tab] = await api.tabs.query({ active: true, currentWindow: true });
  const host = hostOf(tab?.url || '');
  state = await send({ type: 'getState', host, tabId: tab?.id });
  render(host);
}

function render(host) {
  const s = state.settings;
  $('version').textContent = 'v' + state.version;
  $('host').textContent = host || 'This page';
  $('favicon').textContent = host ? host[0] : '•';
  $('pauseToggle').checked = s.paused;

  const rules = Object.entries(state.stats.categories)
    .filter(([k]) => s.categories[k])
    .reduce((a, [, v]) => a + v.dnrRules + v.cosmetic, 0);
  $('rulesNum').textContent = s.paused ? '0' : fmt(rules);
  $('blockedNum').textContent = fmt(state.blocked ?? 0);

  let st, title, text;
  if (!host) {
    st = 'na'; title = 'Not available'; text = 'AdBlocker works on regular websites.';
  } else if (s.paused) {
    st = 'paused'; title = 'Paused'; text = 'AdBlocker is paused on all websites.';
  } else if (state.whitelisted) {
    st = 'off'; title = 'Off on this site'; text = 'Ads are allowed on ' + host + '.';
  } else {
    st = 'on'; title = 'Protected'; text = 'Ads and trackers are blocked on this site.';
  }
  $('status').dataset.state = st;
  $('statusTitle').textContent = title;
  $('statusText').textContent = text;

  $('siteToggle').checked = !state.whitelisted;
  $('siteNote').textContent = state.whitelisted ? 'Ads allowed on this site' : 'Block ads on this site';
  document.querySelector('.site').classList.toggle('disabled', !host || s.paused);
  $('pickBtn').classList.toggle('disabled', !host || s.paused || state.whitelisted);
}

async function setSite(enabled) {
  const host = hostOf(tab.url);
  if (!host) return;
  await send({ type: 'setWhitelisted', host, value: !enabled });
  await api.tabs.reload(tab.id);
  await load();
}

$('powerBtn').addEventListener('click', async () => {
  const host = hostOf(tab?.url || '');
  if (!host) return;
  if (state.settings.paused) {
    await send({ type: 'setPaused', value: false });
    await api.tabs.reload(tab.id);
    return load();
  }
  setSite(state.whitelisted);
});
$('siteToggle').addEventListener('change', (e) => setSite(e.target.checked));
$('pauseToggle').addEventListener('change', async (e) => {
  await send({ type: 'setPaused', value: e.target.checked });
  if (tab?.id != null && hostOf(tab.url)) api.tabs.reload(tab.id);
  load();
});
$('openSettings').addEventListener('click', () => { api.runtime.openOptionsPage(); window.close(); });
$('pickBtn').addEventListener('click', async () => {
  await send({ type: 'startPicker', tabId: tab.id });
  window.close();
});

load();
