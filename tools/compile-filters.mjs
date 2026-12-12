// Compiles Adblock Plus / EasyList style filter lists into:
//   src/rules/<category>.json          declarativeNetRequest static rules
//   src/cosmetic/<category>.css        generic element-hiding CSS
//   src/cosmetic/<category>.json       site-specific element hiding data
//
// Usage: node tools/compile-filters.mjs [--download]
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const FILTERS = path.join(ROOT, 'filters');
const OUT_RULES = path.join(ROOT, 'src', 'rules');
const OUT_COSMETIC = path.join(ROOT, 'src', 'cosmetic');

export const CATEGORIES = {
  ads: { lists: ['easylist.txt'] },
  privacy: { lists: ['easyprivacy.txt'] },
  annoyances: { lists: ['fanboy-annoyance.txt'] },
};

const LIST_URLS = {
  'easylist.txt': 'https://raw.githubusercontent.com/easylist/easylist/gh-pages/easylist.txt',
  'easyprivacy.txt': 'https://raw.githubusercontent.com/easylist/easylist/gh-pages/easyprivacy.txt',
  'fanboy-annoyance.txt': 'https://raw.githubusercontent.com/easylist/easylist/gh-pages/fanboy-annoyance.txt',
};

const TYPE_MAP = {
  script: 'script',
  image: 'image',
  stylesheet: 'stylesheet',
  css: 'stylesheet',
  object: 'object',
  xmlhttprequest: 'xmlhttprequest',
  xhr: 'xmlhttprequest',
  subdocument: 'sub_frame',
  frame: 'sub_frame',
  ping: 'ping',
  beacon: 'ping',
  media: 'media',
  font: 'font',
  websocket: 'websocket',
  other: 'other',
  document: 'main_frame',
  doc: 'main_frame',
};
const ALL_TYPES = ['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object',
  'xmlhttprequest', 'ping', 'media', 'websocket', 'other'];

// Options we can ignore safely (no effect on matching in our engine).
const IGNORED_OPTIONS = new Set(['object-subrequest', 'genericblock', 'elemhide', 'ehide',
  'generichide', 'ghide', 'specifichide', 'shide', 'collapse', '~collapse']);
// Options that make a filter impossible to express in DNR -> skip the filter.
const UNSUPPORTED_OPTIONS = new Set(['csp', 'rewrite', 'redirect', 'redirect-rule', 'removeparam',
  'header', 'sitekey', 'webrtc', 'empty', 'mp4', 'badfilter', 'permissions', 'replace',
  'strict1p', 'strict3p', 'urltransform', 'cname', 'inline-script', 'inline-font', 'urlskip',
  'uritransform', 'jsonprune', 'hls', 'ipaddress', 'reason', 'to']);

const PRIO = { block: 1, allow: 2, important: 3 };

function toAsciiDomain(d) {
  d = d.trim().toLowerCase();
  if (!d) return null;
  if (!/^[\x00-\x7f]*$/.test(d)) d = url.domainToASCII(d);
  if (!d || !/^[a-z0-9.-]+$/.test(d) || d.startsWith('.') || d.endsWith('.')) return null;
  return d;
}

function parseDomainList(value, sep) {
  const include = [], exclude = [];
  let droppedPositive = false;
  for (let raw of value.split(sep)) {
    raw = raw.trim();
    if (!raw) continue;
    const neg = raw.startsWith('~');
    if (neg) raw = raw.slice(1);
    if (raw.includes('*') || raw.startsWith('/')) { if (!neg) droppedPositive = true; continue; }
    const d = toAsciiDomain(raw);
    if (!d) { if (!neg) droppedPositive = true; continue; }
    (neg ? exclude : include).push(d);
  }
  return { include, exclude, droppedPositive };
}

// ---------- network filters ----------
function parseNetworkFilter(line) {
  let action = 'block';
  let text = line;
  if (text.startsWith('@@')) { action = 'allow'; text = text.slice(2); }

  // regex filters are skipped (RE2 / per-extension limits)
  if (/^\/.*\/(\$.*)?$/.test(text) && !text.startsWith('//')) return null;

  let pattern = text, optStr = '';
  const dollar = text.lastIndexOf('$');
  if (dollar !== -1 && !/^\$/.test(text.slice(dollar + 1)) && /^[~a-z0-9_-]+(=|,|$)/i.test(text.slice(dollar + 1))) {
    pattern = text.slice(0, dollar);
    optStr = text.slice(dollar + 1);
  }

  const cond = {};
  const types = new Set();
  const notTypes = new Set();
  let important = false, isDocumentException = false, cosmeticOnlyException = false;
  let popup = false, caseSensitive = false;
  const cosmeticFlags = new Set();

  if (optStr) {
    for (let opt of optStr.split(',')) {
      opt = opt.trim();
      if (!opt) continue;
      const eq = opt.indexOf('=');
      let name = (eq === -1 ? opt : opt.slice(0, eq)).toLowerCase();
      const value = eq === -1 ? '' : opt.slice(eq + 1);
      const neg = name.startsWith('~');
      const bare = neg ? name.slice(1) : name;

      if (bare === 'third-party' || bare === '3p') { cond.domainType = neg ? 'firstParty' : 'thirdParty'; continue; }
      if (bare === 'first-party' || bare === '1p') { cond.domainType = neg ? 'thirdParty' : 'firstParty'; continue; }
      if (name === 'match-case') { caseSensitive = true; continue; }
      if (name === 'important') { important = true; continue; }
      if (name === 'domain' || name === 'from') {
        const { include, exclude, droppedPositive } = parseDomainList(value, '|');
        if (droppedPositive && include.length === 0) return null; // would become too broad
        if (include.length) cond.initiatorDomains = include;
        if (exclude.length) cond.excludedInitiatorDomains = exclude;
        continue;
      }
      if (name === 'denyallow') {
        const { include } = parseDomainList(value, '|');
        if (include.length) cond.excludedRequestDomains = include;
        continue;
      }
      if (name === 'method') {
        const m = value.toLowerCase().split('|').filter((x) => !x.startsWith('~'));
        if (m.length) cond.requestMethods = m;
        continue;
      }
      if (name === 'all') { ALL_TYPES.forEach((t) => types.add(t)); continue; }
      if (name === 'popup') { popup = true; continue; }
      if (bare === 'elemhide' || bare === 'ehide' || bare === 'generichide' || bare === 'ghide' ||
          bare === 'specifichide' || bare === 'shide') {
        cosmeticFlags.add(bare === 'ehide' ? 'elemhide' : bare === 'ghide' ? 'generichide' : bare);
        continue;
      }
      if (TYPE_MAP[bare]) {
        if (bare === 'document' || bare === 'doc') {
          if (action === 'allow') { isDocumentException = true; continue; }
        }
        (neg ? notTypes : types).add(TYPE_MAP[bare]);
        continue;
      }
      if (IGNORED_OPTIONS.has(name)) continue;
      if (UNSUPPORTED_OPTIONS.has(bare)) return null;
      return null; // unknown option -> be safe and skip
    }
  }

  // Cosmetic-only exceptions ($elemhide/$generichide) are handled by the cosmetic engine.
  if (cosmeticFlags.size) {
    cosmeticOnlyException = action === 'allow' && types.size === 0 && !isDocumentException;
  }

  if (popup && types.size === 0) {
    // Popup-only filter: only keep pure ad-domain filters (block navigation to them).
    if (action !== 'block' || !/^\|\|[a-z0-9.-]+\^$/.test(pattern) || cond.initiatorDomains) return null;
    types.add('main_frame');
  }

  // Normalise pattern -> urlFilter
  let p = pattern;
  if (p.startsWith('||*')) p = p.slice(2);
  while (p.startsWith('**')) p = p.slice(1);
  if (p.startsWith('*') && !p.startsWith('*|')) p = p.slice(1);
  if (p.endsWith('*') && !p.endsWith('|*')) p = p.replace(/\*+$/, '');
  if (!/^[\x20-\x7e]*$/.test(p)) return null;

  const rule = { action, cond, types, notTypes, important, isDocumentException, cosmeticFlags,
    cosmeticOnlyException, pattern: p, caseSensitive };
  return rule;
}

function buildDnrRule(r) {
  const condition = { ...r.cond };
  if (r.pattern) condition.urlFilter = r.pattern;
  if (r.caseSensitive) condition.isUrlFilterCaseSensitive = true;

  let actionType = r.action;
  if (r.isDocumentException) {
    actionType = 'allowAllRequests';
    condition.resourceTypes = ['main_frame', 'sub_frame'];
  } else if (r.types.size) {
    condition.resourceTypes = [...r.types].sort();
  } else if (r.notTypes.size) {
    const ex = new Set(r.notTypes); ex.add('main_frame');
    condition.excludedResourceTypes = [...ex].sort();
  }

  // Too broad? (no url filter and no domain restriction)
  if (!condition.urlFilter && !condition.initiatorDomains && !condition.requestDomains) return null;
  if (condition.urlFilter && condition.urlFilter.length < 3 && !condition.initiatorDomains) return null;
  if (condition.urlFilter === '|' || condition.urlFilter === '||') return null;

  const priority = r.important && r.action === 'block' ? PRIO.important : PRIO[r.action];
  return { priority, action: { type: actionType }, condition };
}

// ---------- cosmetic filters ----------
const COSMETIC_RE = /^([^#\s]*?)(##|#@#)(.+)$/;
function parseCosmetic(line) {
  if (/#[?$%]#|#@[?$%]#|##\+js|##\^|#@#\+js|\$\$/.test(line)) return null; // procedural / scriptlets / html
  const m = COSMETIC_RE.exec(line);
  if (!m) return null;
  const [, domainsRaw, sep, selector] = m;
  if (/:-abp-|:has-text\(|:xpath\(|:style\(|:remove\(|:upward\(|:matches-|:min-text-length|:watch-attr|:others\(|:if\(|:contains\(|:matches-path/.test(selector)) return null;
  const include = [], exclude = [];
  if (domainsRaw) {
    for (let d of domainsRaw.split(',')) {
      d = d.trim().toLowerCase();
      if (!d) continue;
      const neg = d.startsWith('~');
      if (neg) d = d.slice(1);
      // keep "entity" wildcards like example.* ; drop others
      if (d.includes('*') && !/^[a-z0-9.-]+\.\*$/.test(d)) continue;
      const ascii = d.endsWith('.*') ? (toAsciiDomain(d.slice(0, -2)) && toAsciiDomain(d.slice(0, -2)) + '.*') : toAsciiDomain(d);
      if (!ascii) continue;
      (neg ? exclude : include).push(ascii);
    }
    if (include.length === 0 && exclude.length === 0) return null;
  }
  return { exception: sep === '#@#', include, exclude, selector: selector.trim() };
}

// ---------- main compile ----------
export async function compile({ download = false, validateSelectors = null } = {}) {
  if (download) {
    for (const [file, u] of Object.entries(LIST_URLS)) {
      process.stdout.write(`Downloading ${file}... `);
      const res = await fetch(u);
      if (!res.ok) throw new Error(`${u}: HTTP ${res.status}`);
      fs.writeFileSync(path.join(FILTERS, file), await res.text());
      console.log('ok');
    }
  }
  fs.mkdirSync(OUT_RULES, { recursive: true });
  fs.mkdirSync(OUT_COSMETIC, { recursive: true });

  const summary = {};
  for (const [cat, { lists }] of Object.entries(CATEGORIES)) {
    const lines = lists.flatMap((f) => fs.readFileSync(path.join(FILTERS, f), 'utf8').split(/\r?\n/));
    const stats = { network: 0, skipped: 0, cosmeticGeneric: 0, cosmeticSpecific: 0 };

    const aggregated = new Map(); // key -> Set(domains)
    const rules = [];
    const seen = new Set();
    // cosmetic
    const genericHide = new Set();
    const genericException = new Map(); // selector -> Set(domains) (domains where generic is NOT applied)
    const specificHide = new Map(); // domain -> Set(selector)
    const specificUnhide = new Map(); // domain -> Set(selector)
    const noGeneric = new Set();
    const noCosmetic = new Set();

    for (let line of lines) {
      line = line.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;

      if (line.includes('#')) {
        const c = parseCosmetic(line);
        if (c) {
          if (c.exception) {
            if (c.include.length === 0) continue; // global exception: ignore
            for (const d of c.include) {
              if (!specificUnhide.has(d)) specificUnhide.set(d, new Set());
              specificUnhide.get(d).add(c.selector);
              if (!genericException.has(c.selector)) genericException.set(c.selector, new Set());
              genericException.get(c.selector).add(d);
            }
          } else if (c.include.length === 0) {
            genericHide.add(c.selector);
            if (c.exclude.length) {
              if (!genericException.has(c.selector)) genericException.set(c.selector, new Set());
              c.exclude.forEach((d) => genericException.get(c.selector).add(d));
            }
          } else {
            for (const d of c.include) {
              if (!specificHide.has(d)) specificHide.set(d, new Set());
              specificHide.get(d).add(c.selector);
            }
            for (const d of c.exclude) {
              if (!specificUnhide.has(d)) specificUnhide.set(d, new Set());
              specificUnhide.get(d).add(c.selector);
            }
          }
          continue;
        }
        if (COSMETIC_RE.test(line) || /#[?$%@]/.test(line)) { stats.skipped++; continue; }
      }

      const r = parseNetworkFilter(line);
      if (!r) { stats.skipped++; continue; }

      if (r.cosmeticFlags.size && r.action === 'allow') {
        const m = /^\|\|([a-z0-9.-]+)\^?$/.exec(r.pattern);
        const doms = m ? [m[1]] : (r.cond.initiatorDomains || []);
        for (const d of doms) {
          if (r.cosmeticFlags.has('elemhide')) noCosmetic.add(d);
          if (r.cosmeticFlags.has('generichide')) noGeneric.add(d);
        }
        if (r.cosmeticOnlyException) continue;
      }

      // Aggregate plain "||domain^" filters into requestDomains rules
      const dm = /^\|\|([a-z0-9.-]+)\^\|?$/.exec(r.pattern);
      const onlyPartyOptions = Object.keys(r.cond).every((k) => k === 'domainType');
      if (dm && onlyPartyOptions && r.notTypes.size === 0 && !r.isDocumentException && !r.caseSensitive &&
          (r.types.size === 0 || (r.types.size === 1 && r.types.has('main_frame')))) {
        const d = toAsciiDomain(dm[1]);
        if (d && d.includes('.')) {
          const key = JSON.stringify([r.action, r.important, r.cond.domainType || '', [...r.types].join()]);
          if (!aggregated.has(key)) aggregated.set(key, new Set());
          aggregated.get(key).add(d);
          stats.network++;
          continue;
        }
      }

      const dnr = buildDnrRule(r);
      if (!dnr) { stats.skipped++; continue; }
      const sig = JSON.stringify(dnr);
      if (seen.has(sig)) continue;
      seen.add(sig);
      rules.push(dnr);
      stats.network++;
    }

    const aggRules = [];
    for (const [key, set] of aggregated) {
      const [action, important, domainType, typesStr] = JSON.parse(key);
      const doms = [...set].sort();
      for (let i = 0; i < doms.length; i += 1000) {
        const condition = { requestDomains: doms.slice(i, i + 1000) };
        if (domainType) condition.domainType = domainType;
        if (typesStr) condition.resourceTypes = typesStr.split(',');
        aggRules.push({ priority: important && action === 'block' ? PRIO.important : PRIO[action],
          action: { type: action }, condition });
      }
    }
    const allRules = [...aggRules, ...rules].map((r, i) => ({ id: i + 1, ...r }));

    // ---- cosmetic output ----
    let generic = [...genericHide];
    if (validateSelectors) generic = await validateSelectors(generic);
    const validGeneric = new Set(generic);
    const genericPure = generic.filter((s) => !genericException.has(s));
    const genericLimited = generic.filter((s) => genericException.has(s))
      .map((s) => [s, [...genericException.get(s)].sort()]);

    // specific selectors: validate too
    let specificSelectors = new Set();
    for (const s of specificHide.values()) s.forEach((x) => specificSelectors.add(x));
    let specArr = [...specificSelectors];
    if (validateSelectors) specArr = await validateSelectors(specArr);
    const validSpecific = new Set(specArr);

    const selectors = [];
    const selIndex = new Map();
    const idx = (s) => { if (!selIndex.has(s)) { selIndex.set(s, selectors.length); selectors.push(s); } return selIndex.get(s); };
    const hide = {};
    for (const [d, set] of [...specificHide.entries()].sort()) {
      const arr = [...set].filter((s) => validSpecific.has(s)).map(idx);
      if (arr.length) { hide[d] = arr; stats.cosmeticSpecific += arr.length; }
    }
    const unhide = {};
    for (const [d, set] of [...specificUnhide.entries()].sort()) unhide[d] = [...set];
    stats.cosmeticGeneric = genericPure.length + genericLimited.length;

    // Generic CSS, grouped so a single unsupported selector only affects a small group
    const groups = [];
    for (let i = 0; i < genericPure.length; i += 20) {
      groups.push(genericPure.slice(i, i + 20).join(',\n') + '\n{display:none!important}');
    }
    fs.writeFileSync(path.join(OUT_COSMETIC, `${cat}.css`), `/* generated by tools/compile-filters.mjs — do not edit */\n${groups.join('\n')}\n`);
    fs.writeFileSync(path.join(OUT_COSMETIC, `${cat}.json`), JSON.stringify({
      selectors, hide, unhide, genericLimited,
      noGeneric: [...noGeneric].sort(), noCosmetic: [...noCosmetic].sort(),
    }));
    fs.writeFileSync(path.join(OUT_RULES, `${cat}.json`), JSON.stringify(allRules));
    stats.dnrRules = allRules.length;
    stats.aggregatedDomains = [...aggregated.values()].reduce((a, s) => a + s.size, 0);
    summary[cat] = stats;
    void validGeneric;
  }
  fs.writeFileSync(path.join(ROOT, 'src', 'rules', 'stats.json'), JSON.stringify({
    generated: new Date().toISOString(),
    categories: Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, {
      networkFilters: v.network, dnrRules: v.dnrRules, cosmetic: v.cosmeticGeneric + v.cosmeticSpecific }])),
  }, null, 2));
  return summary;
}

// Validate CSS selectors with a real Chrome (via Playwright) when available.
export async function chromeSelectorValidator() {
  let pw;
  try { pw = await import('playwright'); } catch { return null; }
  const browser = await pw.chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const page = await browser.newPage();
  const fn = async (list) => {
    const ok = await page.evaluate((arr) => arr.map((s) => {
      try { document.createDocumentFragment().querySelector(s); return CSS.supports(`selector(${s})`); } catch { return false; }
    }), list);
    return list.filter((_, i) => ok[i]);
  };
  fn.close = () => browser.close();
  return fn;
}

if (import.meta.url === url.pathToFileURL(process.argv[1]).href) {
  const download = process.argv.includes('--download');
  const validator = await chromeSelectorValidator();
  if (!validator) console.warn('Playwright not found: CSS selectors will not be validated.');
  const summary = await compile({ download, validateSelectors: validator });
  if (validator) await validator.close();
  console.table(summary);
}
