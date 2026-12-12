// End-to-end tests: loads dist/chrome into a real Chrome and checks blocking.
// Every hostname is mapped to a local test server, so no internet is needed.
// Usage: npm run build && CHROME_PATH=/path/to/chrome node tests/run-tests.mjs [--screens]
import http from 'node:http';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const EXT = path.join(ROOT, 'dist', 'chrome');
const PORT = 8765;
const TLS_PORT = 8766;
const SCREENS = process.argv.includes('--screens');
const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok });
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${info ? `  (${info})` : ''}`);
};

// ---------------- local test server ----------------
const NEWS_PAGE = `<!doctype html><html><head><title>News</title>
<style>body{font-family:sans-serif} .box{width:300px;height:60px;background:#ddd;margin:6px}</style></head><body>
<h1>Daily News</h1>
<div class="box content" id="article">Real article content</div>
<ins class="box adsbygoogle" id="ad1" style="display:block" data-ad-client="ca-pub-123" data-ad-slot="456">GOOGLE AD</ins>
<div class="box ad-slot" id="ad2">BANNER AD</div>
<div class="box" id="right-ad-slot">SITE SPECIFIC AD</div>
<div class="box" id="mybox">Custom element</div>
<script src="http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>
<script src="http://www.google-analytics.com/analytics.js"></script>
<script src="/app.js"></script>
<img src="http://securepubads.g.doubleclick.net/pixel.gif">
<img src="/logo.png">
</body></html>`;

const YT_PAGE = `<!doctype html><html><head><title>yt</title></head><body>
<script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"x"},"adPlacements":[{"a":1}],"playerAds":[1],"adSlots":[2]};</script>
<div id="movie_player" class="html5-video-player"><video></video></div>
<ytd-ad-slot-renderer id="feedad">feed ad</ytd-ad-slot-renderer>
<button class="ytp-ad-skip-button" onclick="window.skipped=true">Skip</button>
<div id="out"></div>
<script>
  window.initialKeys = Object.keys(ytInitialPlayerResponse).sort().join(',');
  window.parsedKeys = Object.keys(JSON.parse('{"playerResponse":{"adPlacements":[1],"streamingData":{}},"x":1}').playerResponse).join(',');
  fetch('/youtubei/v1/player').then(r => r.json()).then(j => { window.fetchKeys = Object.keys(j).sort().join(','); });
</script></body></html>`;

const server = http.createServer((req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  const p = req.url.split('?')[0];
  if (host.endsWith('youtube.com') && p === '/youtubei/v1/player') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ adPlacements: [1], playerAds: [1], streamingData: {}, videoDetails: {} }));
  }
  if (host.endsWith('youtube.com')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(YT_PAGE); }
  if (p === '/' && (host === 'news.example.com' || host === 'www.ndtv.com' || host === 'blog.test.org')) {
    res.writeHead(200, { 'content-type': 'text/html' }); return res.end(NEWS_PAGE);
  }
  if (p.endsWith('.js')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('window.loaded=(window.loaded||0)+1;'); }
  if (p.endsWith('.png') || p.endsWith('.gif')) {
    res.writeHead(200, { 'content-type': 'image/gif' });
    return res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
  }
  res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok');
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
// YouTube is HSTS-preloaded, so it needs an HTTPS test server (self-signed certificate)
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adb-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
  '-keyout', path.join(certDir, 'k.pem'), '-out', path.join(certDir, 'c.pem')], { stdio: 'ignore' });
const tlsServer = https.createServer({ key: fs.readFileSync(path.join(certDir, 'k.pem')), cert: fs.readFileSync(path.join(certDir, 'c.pem')) },
  (req, res) => server.emit('request', req, res));
await new Promise((r) => tlsServer.listen(TLS_PORT, '127.0.0.1', r));

// ---------------- launch Chrome with the extension ----------------
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adb-test-'));
const context = await chromium.launchPersistentContext(userDataDir, {
  ignoreHTTPSErrors: true,
  executablePath: process.env.CHROME_PATH || undefined,
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: [
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    `--host-resolver-rules=MAP *.youtube.com 127.0.0.1:${TLS_PORT}, MAP * 127.0.0.1:${PORT}, EXCLUDE localhost`,
    '--ignore-certificate-errors',
    '--no-proxy-server',
    '--no-first-run',
  ],
});

let [sw] = context.serviceWorkers();
if (!sw) sw = await context.waitForEvent('serviceworker');
const extId = new URL(sw.url()).host;
console.log('Extension id:', extId);

// a page inside the extension for calling extension APIs
const ext = await context.newPage();
await ext.goto(`chrome-extension://${extId}/options/options.html`);
const msg = (m) => ext.evaluate((m) => chrome.runtime.sendMessage(m), m);
await ext.waitForTimeout(1500); // onInstalled -> applySettings

// ---------------- 1. ruleset validity ----------------
console.log('\nRulesets');
const enabled = await ext.evaluate(() => chrome.declarativeNetRequest.getEnabledRulesets());
check('all 3 rulesets enabled', ['ads', 'privacy', 'annoyances'].every((r) => enabled.includes(r)), enabled.join(','));
const invalid = await ext.evaluate(async () => {
  const bad = [];
  for (const id of ['ads', 'privacy', 'annoyances']) {
    const rules = await (await fetch(`/rules/${id}.json`)).json();
    for (let i = 0; i < rules.length; i += 2000) {
      let batch = rules.slice(i, i + 2000).map((r, k) => ({ ...r, id: k + 1 }));
      for (;;) {
        try {
          await chrome.declarativeNetRequest.updateSessionRules({ addRules: batch });
          await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: batch.map((r) => r.id) });
          break;
        } catch (e) {
          const m = /Rule with id (\d+)/.exec(e.message);
          if (!m) { bad.push(`${id}: ${e.message}`); break; }
          const rid = Number(m[1]);
          bad.push(`${id}: ${JSON.stringify(batch.find((r) => r.id === rid))} -> ${e.message}`);
          batch = batch.filter((r) => r.id !== rid);
        }
      }
    }
  }
  return bad;
});
check('every DNR rule is valid in Chrome', invalid.length === 0, invalid.length ? `${invalid.length} invalid` : 'all valid');
if (invalid.length) console.log(invalid.slice(0, 10).join('\n'));

const outcome = await ext.evaluate(async () => {
  const t = (u, type, initiator) => chrome.declarativeNetRequest.testMatchOutcome({ url: u, type, initiator, tabId: -1 })
    .then((r) => r.matchedRules.map((x) => x.rulesetId).join(',') || 'none');
  return {
    adsense: await t('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', 'script', 'https://news.example.com'),
    doubleclick: await t('https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'script', 'https://news.example.com'),
    analytics: await t('https://www.google-analytics.com/analytics.js', 'script', 'https://news.example.com'),
    normal: await t('https://news.example.com/app.js', 'script', 'https://news.example.com'),
    jquery: await t('https://code.jquery.com/jquery-3.7.1.min.js', 'script', 'https://news.example.com'),
  };
});
check('Google AdSense blocked', outcome.adsense !== 'none', outcome.adsense);
check('DoubleClick blocked', outcome.doubleclick !== 'none', outcome.doubleclick);
check('Google Analytics blocked', outcome.analytics !== 'none', outcome.analytics);
check('normal site script allowed', outcome.normal === 'none');
check('jQuery CDN allowed', outcome.jquery === 'none');

// ---------------- 2. real page load ----------------
async function loadNews(host = 'news.example.com') {
  const page = await context.newPage();
  const failed = new Map();
  page.on('requestfailed', (r) => failed.set(r.url(), r.failure()?.errorText));
  await page.goto(`http://${host}/`, { waitUntil: 'load' });
  await page.waitForTimeout(700);
  const vis = await page.evaluate(() => Object.fromEntries(['article', 'ad1', 'ad2', 'right-ad-slot', 'mybox']
    .map((id) => [id, getComputedStyle(document.getElementById(id)).display !== 'none'])));
  const loaded = await page.evaluate(() => window.loaded || 0);
  return { page, failed, vis, loaded };
}

console.log('\nPage blocking');
let r = await loadNews();
const blockedByClient = (u) => r.failed.get(u) === 'net::ERR_BLOCKED_BY_CLIENT';
check('AdSense script blocked on page', blockedByClient('http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js'));
check('Analytics tracker blocked on page', blockedByClient('http://www.google-analytics.com/analytics.js'));
check('DoubleClick pixel blocked on page', blockedByClient('http://securepubads.g.doubleclick.net/pixel.gif'));
check('site own script still loads', r.loaded === 1, `loaded=${r.loaded}`);
check('article content visible', r.vis.article);
check('AdSense <ins class=adsbygoogle> hidden', !r.vis.ad1);
check('.ad-slot element hidden', !r.vis.ad2);
const count = await msg({ type: 'getState', host: 'news.example.com', tabId: await ext.evaluate(async () => (await chrome.tabs.query({ url: 'http://news.example.com/*' }))[0]?.id) });
check('popup blocked counter works', count.blocked >= 3, `blocked=${count.blocked}`);
await r.page.close();

console.log('\nSite-specific cosmetic filters');
r = await loadNews('www.ndtv.com');
check('ndtv.com##' + '#right-ad-slot hidden on ndtv.com', !r.vis['right-ad-slot']);
await r.page.close();
r = await loadNews();
check('same element visible on other sites', r.vis['right-ad-slot']);
await r.page.close();

// ---------------- 3. whitelist ----------------
console.log('\nAllowed sites (whitelist)');
await msg({ type: 'setWhitelisted', host: 'news.example.com', value: true });
r = await loadNews();
check('ads not blocked on allowed site', !blockedByClient('http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js') && r.loaded >= 2, `loaded=${r.loaded}`);
check('ad elements visible on allowed site', r.vis.ad1 && r.vis.ad2);
await r.page.close();
r = await loadNews('blog.test.org');
check('other sites still blocked', blockedByClient('http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js') && !r.vis.ad1);
await r.page.close();
await msg({ type: 'setWhitelisted', host: 'news.example.com', value: false });
r = await loadNews();
check('blocking returns after removing site', blockedByClient('http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js') && !r.vis.ad1);
await r.page.close();

// ---------------- 4. pause ----------------
console.log('\nPause');
await msg({ type: 'setPaused', value: true });
r = await loadNews();
check('nothing blocked while paused', !blockedByClient('http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js') && r.vis.ad1);
await r.page.close();
await msg({ type: 'setPaused', value: false });
r = await loadNews();
check('blocking resumes after pause', blockedByClient('http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js') && !r.vis.ad1);
await r.page.close();

// ---------------- 5. categories ----------------
console.log('\nFilter list toggles');
await msg({ type: 'setCategory', category: 'privacy', value: false });
r = await loadNews();
check('trackers allowed when privacy list is off', !blockedByClient('http://www.google-analytics.com/analytics.js'));
check('ads still blocked when privacy list is off', blockedByClient('http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js'));
await r.page.close();
await msg({ type: 'setCategory', category: 'privacy', value: true });

// ---------------- 6. custom element (picker) ----------------
console.log('\nBlock an element (picker)');
r = await loadNews();
await r.page.evaluate(() => 0);
const tabId = await ext.evaluate(async () => (await chrome.tabs.query({ url: 'http://news.example.com/*' }))[0].id);
await msg({ type: 'startPicker', tabId });
await r.page.waitForTimeout(300);
const box = await r.page.locator('#mybox').boundingBox();
await r.page.mouse.move(box.x + 20, box.y + 20);
await r.page.mouse.click(box.x + 20, box.y + 20);
await r.page.waitForTimeout(200);
if (SCREENS) await r.page.screenshot({ path: path.join(ROOT, 'docs', 'img', 'picker.png') });
// click the "Block element" button inside the closed shadow root via keyboard-free path: use the exposed button position
await r.page.evaluate(() => 0);
const vp = r.page.viewportSize();
// panel is fixed bottom-right (340px wide); "Block element" button is the bottom-right button
await r.page.mouse.click(vp.width - 16 - 14 - 70, vp.height - 16 - 14 - 15);
await r.page.waitForTimeout(500);
let st = await msg({ type: 'getState' });
check('picker saved a rule', (st.settings.custom['news.example.com'] || []).length === 1, JSON.stringify(st.settings.custom));
await r.page.close();
r = await loadNews();
check('picked element stays hidden after reload', !r.vis.mybox && r.vis.article);
await r.page.close();
await msg({ type: 'removeCustom', host: 'news.example.com' });

// ---------------- 7. YouTube ----------------
console.log('\nYouTube');
const yt = await context.newPage();
await yt.goto('https://www.youtube.com/watch?v=x');
await yt.waitForTimeout(1500);
const ytr = await yt.evaluate(() => ({
  initial: window.initialKeys, parsed: window.parsedKeys, fetched: window.fetchKeys, skipped: !!window.skipped,
  feedHidden: !document.getElementById('feedad') || getComputedStyle(document.getElementById('feedad')).display === 'none',
}));
check('ad data removed from ytInitialPlayerResponse', ytr.initial === 'videoDetails', ytr.initial);
check('ad data removed from JSON.parse', ytr.parsed === 'streamingData', ytr.parsed);
check('ad data removed from fetch().json()', ytr.fetched === 'streamingData,videoDetails', ytr.fetched);
check('in-feed ad slot removed', ytr.feedHidden);
await yt.evaluate(() => document.getElementById('movie_player').classList.add('ad-showing'));
await yt.waitForTimeout(800);
check('skip button auto-clicked during ad', await yt.evaluate(() => !!window.skipped));
await yt.close();

// ---------------- 8. UI screenshots ----------------
if (SCREENS) {
  fs.mkdirSync(path.join(ROOT, 'docs', 'img'), { recursive: true });
  const news = await context.newPage();
  await news.goto('http://news.example.com/');
  const tid = await ext.evaluate(async () => (await chrome.tabs.query({ url: 'http://news.example.com/*' }))[0].id);
  for (const scheme of ['light', 'dark']) {
    const pop = await context.newPage();
    await pop.emulateMedia({ colorScheme: scheme });
    await pop.setViewportSize({ width: 340, height: 560 });
    await pop.addInitScript((tid) => {
      const q = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = async () => [await chrome.tabs.get(tid)];
      void q;
    }, tid);
    await pop.goto(`chrome-extension://${extId}/popup/popup.html`);
    await pop.waitForTimeout(600);
    const h = await pop.evaluate(() => document.body.scrollHeight);
    await pop.setViewportSize({ width: 340, height: h });
    await pop.screenshot({ path: path.join(ROOT, 'docs', 'img', `popup-${scheme}.png`), scale: 'device' });
    await pop.close();
  }
  const opt = await context.newPage();
  await opt.setViewportSize({ width: 1200, height: 820 });
  await opt.goto(`chrome-extension://${extId}/options/options.html`);
  await opt.waitForTimeout(500);
  await opt.screenshot({ path: path.join(ROOT, 'docs', 'img', 'settings.png') });
  await opt.close();
  await news.close();
  console.log('\nScreenshots saved to docs/img/');
}

await context.close();
server.close();
tlsServer.close();
const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} tests passed`);
process.exit(failed.length ? 1 : 0);
