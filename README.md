<p align="center">
  <img src="docs/img/logo.svg" width="96" alt="AdBlocker logo">
</p>

<h1 align="center">AdBlocker</h1>

<p align="center">
  A free, open-source ad blocker for <b>Chrome</b> and <b>Firefox</b> (Manifest V3).<br>
  It blocks ads, pop-ups, trackers, YouTube ads, cookie notices and annoyances on every website.
</p>

<p align="center">
  <a href="release/AdBlocker-Chrome-1.0.0.zip"><b>⬇ Download for Chrome</b></a> ·
  <a href="release/AdBlocker-Firefox-1.0.0.xpi"><b>⬇ Download for Firefox</b></a> ·
  <a href="https://ms-bytes.github.io/Adblocker/">Website</a>
</p>

<p align="center"><img src="docs/img/popup-light.png" width="300" alt="AdBlocker popup"></p>

## Features

- **All kinds of ads**: banners, video ads, pop-ups and pop-unders, sponsored links and text ads (EasyList)
- **Tracker protection**: analytics, tracking pixels and fingerprinting (EasyPrivacy)
- **Annoyances**: cookie notices, newsletter pop-ups, social widgets and chat boxes (Fanboy's Annoyance list)
- **YouTube ads**: removes ad data from the player, auto-skips any ad that gets through, and hides feed and banner ads
- **Block an element**: point and click to hide anything on a page, permanently
- **Allowed sites**: switch blocking off for any site with one click
- **Pause** blocking everywhere, a **blocked counter** on the toolbar icon, and **light and dark** themes
- **Private**: no servers, no analytics, and no data ever leaves your browser

## Install

### Chrome, Edge, Brave, Opera
1. Download [`AdBlocker-Chrome-1.0.0.zip`](release/AdBlocker-Chrome-1.0.0.zip) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder.

### Firefox 128+
1. Download [`AdBlocker-Firefox-1.0.0.xpi`](release/AdBlocker-Firefox-1.0.0.xpi).
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick the `.xpi`.

> To install permanently in Firefox, the add-on must be signed by Mozilla. Upload the `.xpi` to
> [addons.mozilla.org](https://addons.mozilla.org/developers/) (free; choose "On your own" for self-distribution).

## How it works

| Part | What it does |
|---|---|
| `src/rules/*.json` | ~16,700 `declarativeNetRequest` rules compiled from the filter lists (100,000+ ad and tracker domains) |
| `src/cosmetic/*.css` | Generic element-hiding rules, injected into every page |
| `src/cosmetic/*.json` | Site-specific element-hiding rules, injected by the background script |
| `src/content/youtube*.js` | Removes YouTube player ad data and skips leftover ads |
| `src/content/picker.js` | The "Block an element" picker |
| `src/popup`, `src/options` | User interface |

## Development

```bash
npm install
npm run filters:update   # download the latest filter lists and compile them
npm run build            # builds dist/chrome, dist/firefox and the files in release/
npm test                 # end-to-end tests in a real Chrome (set CHROME_PATH)
npm run lint:firefox     # Mozilla's add-on linter
```

The test suite loads the extension into Chrome and checks network blocking, element hiding,
site-specific rules, allowed sites, pause, filter list toggles, the element picker and YouTube ad removal.

## License

GPL-3.0-or-later. Filter lists © EasyList authors (GPLv3 / CC BY-SA 3.0).
