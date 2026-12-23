# RelayBrowser Desktop

A downloadable Electron companion app that runs a **local, isolated browser bridge** on `http://127.0.0.1:47290`.

Use this when you want end users to run RelayBrowser on their own computer so web apps (such as a web-novel / fanfic archiver, personal research reader, or exporter) can make requests through the user's own local IP and real browser sessions — with seamless human-in-the-loop recovery for Cloudflare checks, CAPTCHAs, and logins.

## Run Locally

```bash
npm install
npm start
```

## Run Unit Tests

```bash
npm test
```

## Build Installers (macOS / Windows / Linux)

```bash
npm run build:mac    # .dmg and .zip
npm run build:win    # .exe installer and portable
npm run build:linux  # .AppImage and .deb
```

Installers are written to `dist/`.

## How Web Apps Connect (Pairing Flow)

1. The web app checks `GET http://127.0.0.1:47290/api/health`.
2. If running, it calls `POST http://127.0.0.1:47290/api/v1/pair` with:
   ```json
   {
     "name": "StoryVault Archiver",
     "description": "Fetch chapters from sites behind login or Cloudflare",
     "initialUrl": "https://example.com"
   }
   ```
3. RelayBrowser Desktop pops an approval prompt showing the caller's exact web `Origin`.
4. Once the user clicks **Approve**, RelayBrowser creates an isolated Electron partition (`persist:rb_<appId>`), allows that origin via CORS/PNA, and returns `{ appId, apiKey }`.
5. The web app uses the included `relaybrowser-client.js` (or `openapi.json`) to scrape chapters, flag blocked pages, wait for human fixes, and automatically retry.

```js
import { RelayBrowserClient } from './relaybrowser-client.js';

const relay = new RelayBrowserClient();
if ((await relay.ping()).online) {
  await relay.pair({
    name: 'StoryVault Archiver',
    initialUrl: 'https://example.com/story/1',
  });

  const chapter = await relay.scrapeWithHumanLoop({
    url: 'https://example.com/story/1/chapter-12',
    extractSelector: '#chapter-content',
    onFlagged: () => console.log('Please complete login/CAPTCHA in RelayBrowser Desktop'),
  });
  console.log(chapter.extractedText);
}
```

## Security Model

- Listens strictly on `127.0.0.1:47290` (loopback only, never exposed on LAN).
- Web origins must be explicitly approved by the user before receiving an API key or CORS access.
- Every paired app gets its own isolated cookies, `localStorage`, and IndexedDB partition.
- API keys are stored only as SHA-256 hashes and verified in constant time.
- Private network, loopback, and cloud metadata target URLs are blocked by default (`ALLOW_LOCAL_TARGETS=1` overrides this only for local testing).
