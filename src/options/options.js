'use strict';
const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);
const send = (msg) => api.runtime.sendMessage(msg);

const ICONS = {
  ads: '<path d="M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4z"/><path d="M8.5 12.5l2.3 2.3 4.7-5"/>',
  privacy: '<circle cx="12" cy="12" r="3"/><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><path d="M4 4l16 16"/>',
  annoyances: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M9 9l6 6M15 9l-6 6"/>',
  youtube: '<rect x="2" y="5" width="20" height="14" rx="4"/><path d="M10 9l5 3-5 3V9z"/>',
};
const CATS = [
  { id: 'ads', title: 'Ads', desc: 'Banner, video, pop-up and text ads on all websites (EasyList).' },
  { id: 'privacy', title: 'Trackers & analytics', desc: 'Stops companies tracking you across the web (EasyPrivacy).' },
  { id: 'annoyances', title: 'Annoyances', desc: 'Cookie notices, newsletter pop-ups, social widgets and chat boxes.' },
  { id: 'youtube', title: 'YouTube ads', desc: 'Removes and skips video ads, banners and sponsored results on YouTube.' },
];

let state;

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 1800);
}

function el(tag, attrs = {}, children = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of [].concat(children)) if (c) e.append(c);
  return e;
}

function svgIcon(id) {
  const span = document.createElement('span');
  span.className = 'ico';
  const markup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICONS[id] + '</svg>';
  const svg = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
  span.append(document.importNode(svg, true));
  return span;
}

async function load() {
  state = await send({ type: 'getState' });
  render();
}

function render() {
  const s = state.settings;
  $('version').textContent = 'Version ' + state.version;
  $('pauseToggle').checked = s.paused;
  $('sideStatus').classList.toggle('paused', s.paused);
  $('sideStatusText').textContent = s.paused ? 'Protection is paused' : 'Protection is on';

  // categories
  const list = $('categoryList');
  list.replaceChildren();
  for (const c of CATS) {
    const st = state.stats.categories[c.id];
    const count = st ? `${(st.dnrRules + st.cosmetic).toLocaleString()} rules` : 'Built-in';
    const input = el('input', { type: 'checkbox' });
    input.checked = !!s.categories[c.id];
    input.addEventListener('change', async () => {
      await send({ type: 'setCategory', category: c.id, value: input.checked });
      toast(`${c.title} ${input.checked ? 'enabled' : 'disabled'}`);
      load();
    });
    list.append(el('label', { class: 'row' }, [
      svgIcon(c.id),
      el('div', { class: 'txt' }, [el('strong', { text: c.title }), el('span', { class: 'muted', text: c.desc })]),
      el('span', { class: 'badge', text: count }),
      el('span', { class: 'switch' }, [input, el('span')]),
    ]));
  }

  // allowed sites
  const ul = $('siteList');
  ul.replaceChildren();
  for (const h of s.whitelist) {
    ul.append(el('li', {}, [h, el('button', { class: 'x', title: 'Remove', 'aria-label': `Remove ${h}`, text: '×',
      onclick: async () => { await send({ type: 'setWhitelist', list: s.whitelist.filter((x) => x !== h) }); toast(`${h} removed`); load(); } })]));
  }
  $('siteEmpty').hidden = s.whitelist.length > 0;

  // custom elements
  const cl = $('customList');
  cl.replaceChildren();
  const hosts = Object.keys(s.custom).sort();
  for (const h of hosts) {
    const group = el('div', { class: 'host-group' }, [
      el('h4', {}, [h, el('button', { class: 'link-btn', text: 'Remove all',
        onclick: async () => { await send({ type: 'removeCustom', host: h }); toast('Removed'); load(); } })]),
    ]);
    for (const sel of s.custom[h]) {
      group.append(el('div', { class: 'sel' }, [el('code', { text: sel }), el('button', { class: 'x', title: 'Remove', text: '×',
        onclick: async () => { await send({ type: 'removeCustom', host: h, selector: sel }); toast('Removed'); load(); } })]));
    }
    cl.append(group);
  }
  $('customEmpty').hidden = hosts.length > 0;

  const gen = state.stats.generated ? new Date(state.stats.generated) : null;
  $('generated').textContent = gen ? `Filter lists updated: ${gen.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}` : '';
}

$('pauseToggle').addEventListener('change', async (e) => {
  await send({ type: 'setPaused', value: e.target.checked });
  toast(e.target.checked ? 'AdBlocker paused' : 'AdBlocker resumed');
  load();
});

$('addSiteForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = $('siteInput').value.trim();
  if (!v) return;
  const res = await send({ type: 'setWhitelist', list: [...state.settings.whitelist, v] });
  const host = v.toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '').replace(/^www\./, '');
  if (res.whitelist?.includes(host)) { toast(`${host} added`); $('siteInput').value = ''; } else toast('Please enter a valid website, e.g. example.com');
  load();
});

$('resetBtn').addEventListener('click', async () => {
  if (!confirm('Reset all AdBlocker settings, allowed sites and blocked elements?')) return;
  await send({ type: 'resetAll' });
  toast('Settings reset');
  load();
});

// nav highlight
const links = [...document.querySelectorAll('nav a')];
const io = new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) {
    links.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#' + en.target.id));
  }
}, { rootMargin: '-30% 0px -60% 0px' });
['filters', 'sites', 'custom', 'about'].forEach((id) => io.observe($(id)));

// welcome + host permission check (Firefox may not grant all-sites access automatically)
async function checkPermissions() {
  const welcome = location.hash === '#welcome';
  let granted = true;
  try { granted = await api.permissions.contains({ origins: ['<all_urls>'] }); } catch (_) {}
  $('welcome').hidden = !(welcome || !granted);
  $('permBox').hidden = granted;
}
$('grantBtn').addEventListener('click', async () => {
  try {
    const ok = await api.permissions.request({ origins: ['<all_urls>'] });
    if (ok) { toast('Thanks! AdBlocker can now work on all websites.'); await send({ type: 'setPaused', value: state.settings.paused }); }
  } catch (e) { toast(String(e.message || e)); }
  checkPermissions();
});

checkPermissions();
load();
