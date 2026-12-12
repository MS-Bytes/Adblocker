/* AdBlocker — element picker. Injected on demand from the popup. */
(() => {
  'use strict';
  const api = globalThis.browser ?? globalThis.chrome;
  if (window.__adblockerPicker) { window.__adblockerPicker.focus(); return; }

  const host = document.createElement('adblocker-picker');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
  <style>
    :host{all:initial}
    .box{position:fixed;pointer-events:none;border:2px solid #e11d48;background:rgba(225,29,72,.18);
      border-radius:4px;transition:all .08s ease-out;box-shadow:0 0 0 99999px rgba(15,23,42,.25)}
    .tag{position:fixed;pointer-events:none;background:#e11d48;color:#fff;font:600 11px/1.6 system-ui,sans-serif;
      padding:1px 7px;border-radius:4px;white-space:nowrap;max-width:60vw;overflow:hidden;text-overflow:ellipsis}
    .panel{position:fixed;right:16px;bottom:16px;width:340px;pointer-events:auto;background:#0f172a;color:#e2e8f0;
      font:13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;border-radius:14px;padding:14px;
      box-shadow:0 20px 50px rgba(0,0,0,.45);border:1px solid #1e293b}
    .panel h3{margin:0 0 4px;font-size:14px;color:#fff;display:flex;align-items:center;gap:8px}
    .panel h3 span{width:10px;height:10px;border-radius:50%;background:#e11d48;display:inline-block}
    .panel p{margin:0 0 10px;color:#94a3b8;font-size:12px}
    textarea{width:100%;box-sizing:border-box;height:58px;resize:none;background:#020617;color:#f8fafc;border:1px solid #334155;
      border-radius:8px;padding:8px;font:12px/1.4 ui-monospace,Consolas,monospace}
    .row{display:flex;gap:8px;margin-top:10px}
    button{flex:1;border:0;border-radius:8px;padding:8px 10px;font:600 12px system-ui,sans-serif;cursor:pointer;
      background:#1e293b;color:#e2e8f0}
    button:hover{background:#334155}
    button.primary{background:#e11d48;color:#fff}
    button.primary:hover{background:#be123c}
    .count{font-size:12px;color:#fda4af;margin-top:6px}
  </style>
  <div class="box" hidden></div><div class="tag" hidden></div>
  <div class="panel">
    <h3><span></span>Block an element</h3>
    <p>Hover over an ad and click it. Use ↑ / ↓ to select a bigger or smaller area. Esc to cancel.</p>
    <textarea spellcheck="false" placeholder="Click an element on the page…"></textarea>
    <div class="count"></div>
    <div class="row">
      <button data-a="up" title="Select parent">Bigger ↑</button>
      <button data-a="down" title="Select child">Smaller ↓</button>
    </div>
    <div class="row">
      <button data-a="cancel">Cancel</button>
      <button data-a="block" class="primary">Block element</button>
    </div>
  </div>`;
  const box = root.querySelector('.box');
  const tag = root.querySelector('.tag');
  const panel = root.querySelector('.panel');
  const ta = root.querySelector('textarea');
  const count = root.querySelector('.count');

  let hovered = null, picked = null, history = [];

  const cssEsc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^a-zA-Z0-9_-]/g, '\\$&'));
  const stableClass = (c) => c && !/\d{3,}|^[a-z]{1,2}\d|__|--[a-z0-9]{5,}|^css-|^sc-|^jsx-/i.test(c) && c.length < 40;
  const stableId = (id) => id && !/\d{4,}|[:.]/.test(id) && id.length < 40;

  function part(el) {
    let s = el.localName;
    if (stableId(el.id)) return `#${cssEsc(el.id)}`;
    const cls = [...el.classList].filter(stableClass).slice(0, 3);
    if (cls.length) s += cls.map((c) => '.' + cssEsc(c)).join('');
    const parent = el.parentElement;
    if (parent) {
      const same = [...parent.children].filter((x) => x.localName === el.localName);
      if (same.length > 1 && !cls.length) s += `:nth-of-type(${same.indexOf(el) + 1})`;
    }
    return s;
  }

  function selectorFor(el) {
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement && parts.length < 5) {
      const p = part(cur);
      parts.unshift(p);
      const sel = parts.join(' > ');
      try { if (document.querySelectorAll(sel).length === 1 || p.startsWith('#')) return sel; } catch (_) {}
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  function show(el, locked) {
    if (!el) { box.hidden = tag.hidden = true; return; }
    const r = el.getBoundingClientRect();
    box.hidden = tag.hidden = false;
    Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px',
      borderStyle: locked ? 'solid' : 'dashed' });
    tag.textContent = `${el.localName}${el.id ? '#' + el.id : ''}  ${Math.round(r.width)}×${Math.round(r.height)}`;
    Object.assign(tag.style, { left: Math.max(4, r.left) + 'px', top: Math.max(4, r.top - 22) + 'px' });
  }

  function updateCount() {
    const sel = ta.value.trim();
    if (!sel) { count.textContent = ''; return; }
    try { const n = document.querySelectorAll(sel).length; count.textContent = `${n} element${n === 1 ? '' : 's'} will be hidden`; }
    catch { count.textContent = 'Invalid selector'; }
  }

  function pick(el) {
    picked = el;
    ta.value = selectorFor(el);
    show(el, true);
    updateCount();
  }

  const isOurs = (e) => e.composedPath().includes(host);

  function onMove(e) {
    if (picked || isOurs(e)) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (el && el !== hovered && el !== host) { hovered = el; show(el, false); }
  }
  function onClick(e) {
    if (isOurs(e)) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (el && el !== host) { history = []; pick(el); }
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); stop(); }
    else if (picked && e.key === 'ArrowUp') { e.preventDefault(); act('up'); }
    else if (picked && e.key === 'ArrowDown') { e.preventDefault(); act('down'); }
  }

  function act(a) {
    if (a === 'cancel') return stop();
    if (a === 'up' && picked?.parentElement && picked.parentElement !== document.body && picked.parentElement !== document.documentElement) {
      history.push(picked); pick(picked.parentElement);
    } else if (a === 'down' && history.length) {
      pick(history.pop());
    } else if (a === 'block') {
      const sel = ta.value.trim();
      if (!sel) return;
      try { document.querySelectorAll(sel); } catch { count.textContent = 'Invalid selector'; return; }
      document.querySelectorAll(sel).forEach((x) => x.style.setProperty('display', 'none', 'important'));
      api.runtime.sendMessage({ type: 'addCustom', host: location.hostname, selector: sel });
      stop();
    }
  }

  panel.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) act(b.dataset.a); });
  ta.addEventListener('input', () => {
    updateCount();
    try { const el = document.querySelector(ta.value); if (el) show(el, true); } catch (_) {}
  });

  function stop() {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    host.remove();
    delete window.__adblockerPicker;
  }

  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
  (document.body || document.documentElement).appendChild(host);
  window.__adblockerPicker = { focus: () => ta.focus() };
})();
