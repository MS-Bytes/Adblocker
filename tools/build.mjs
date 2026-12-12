// Builds browser-specific packages:
//   dist/chrome/   dist/firefox/          unpacked extensions
//   release/AdBlocker-Chrome-<v>.zip       for Chrome / Edge / Brave / Opera
//   release/AdBlocker-Firefox-<v>.xpi      for Firefox
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = pkg.version;

const base = {
  manifest_version: 3,
  name: 'AdBlocker — Block All Ads',
  short_name: 'AdBlocker',
  version: VERSION,
  description: 'Fast, free ad blocker. Blocks ads, pop-ups, trackers, YouTube ads, cookie notices and annoyances on every website.',
  homepage_url: 'https://github.com/MS-Bytes/Adblocker',
  icons: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' },
  action: {
    default_title: 'AdBlocker',
    default_popup: 'popup/popup.html',
    default_icon: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png' },
  },
  permissions: ['declarativeNetRequest', 'declarativeNetRequestFeedback', 'scripting', 'storage', 'webNavigation'],
  host_permissions: ['<all_urls>'],
  declarative_net_request: {
    rule_resources: ['ads', 'privacy', 'annoyances'].map((id) => ({ id, enabled: true, path: `rules/${id}.json` })),
  },
  options_ui: { page: 'options/options.html', open_in_tab: true },
};

const targets = {
  chrome: {
    ...base,
    minimum_chrome_version: '111',
    background: { service_worker: 'background.js' },
  },
  firefox: {
    ...base,
    background: { scripts: ['background.js'] },
    browser_specific_settings: {
      gecko: {
        id: 'adblocker@ms-bytes.github.io',
        strict_min_version: '128.0',
        data_collection_permissions: { required: ['none'] },
      },
    },
  },
};

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

fs.rmSync(path.join(ROOT, 'dist'), { recursive: true, force: true });
fs.mkdirSync(path.join(ROOT, 'release'), { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'release'))) fs.rmSync(path.join(ROOT, 'release', f));

for (const [name, manifest] of Object.entries(targets)) {
  const out = path.join(ROOT, 'dist', name);
  copyDir(SRC, out);
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  const file = name === 'chrome' ? `AdBlocker-Chrome-${VERSION}.zip` : `AdBlocker-Firefox-${VERSION}.xpi`;
  execFileSync('zip', ['-qr9X', path.join(ROOT, 'release', file), '.'], { cwd: out });
  console.log(`built dist/${name}  ->  release/${file}`);
}
