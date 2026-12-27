# Threshold for Chrome

A calm, local-first Chrome extension inspired by **Threshold: Screen Time Pause** (the iPhone app now called Archie). It puts a deliberate pause between an impulse and a distracting site—not a hard blocker.

## What it does

- Pauses selected HTTP(S) sites before they open.
- Asks **“What did you come for?”** with a written intention or a quick reason.
- Lets you choose a visit length within your shared daily limit and optional per-site limits.
- Shows a small live-visit pill while you browse.
- Asks **“How did it go?”** when the visit ends: Completed, Some of it, or Not this time.
- Keeps a session journal, weekly usage chart, intention score, and under-limit streak.
- Includes a toolbar popup, a full settings dashboard, light/dark themes, and JSON export.
- Uses no account, analytics, advertising, or network requests. Intentions and history stay in `chrome.storage.local`.
- Isolates the in-page visit pill and check-in in a shadow root so website CSS cannot distort them.

## Download and install

The downloadable artifacts are in [`downloads/`](downloads/):

- **`threshold-web-app.html`** — a single local HTML file. Double-click it to open the standalone Today, Pause, Sessions, and Settings app. It needs no server, account, payment, or internet connection. Its data is stored separately in browser local storage. This mode tracks local visits; it does not automatically block websites.
- **`threshold-chrome-extension.zip`** — the Chrome MV3 extension package. Extract it, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the extracted folder itself. That folder must contain `manifest.json` at its root; do not select the ZIP or an outer folder.

The extension pauses selected HTTP(S) websites in Chrome tabs. Neither download provides system-wide blocking across Mac apps. The standalone app and extension use separate local data.

To rebuild both downloads with Python’s standard library:

```sh
npm run build
```

## Chrome development install

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this repository’s `extension/` folder.
4. Pin Threshold to your toolbar if you like.

The default list includes Instagram, YouTube, X, and Reddit. Add or remove sites from the dashboard’s **Sites** tab. Chrome will request access to web pages because the extension must be able to pause any site you add; it does not read page content or send browsing data anywhere.

## Try the interactive preview

From the repository root, run:

```sh
python3 -m http.server 8000 --bind 0.0.0.0
```

Open the preview served by the workspace. The landing page includes a working pause-screen demo and links to the dashboard and popup. Normal web pages use local demo data; the installed extension uses the real Chrome APIs.

## Project layout

```text
extension/
  manifest.json       Manifest V3 configuration
  background.js       Navigation gates, timers, local state, check-ins
  content.js          In-page visit pill and review overlay
  pause.html/.js      Pre-visit intention and minute selection
  popup.html/.js      Compact toolbar dashboard
  dashboard.html/.js  Sites, sessions, settings, and insights
  shared.js           Shared validation, limits, and statistics
  demo.js / api.js    Local-only web-preview bridge
  styles.css          Shared visual system
index.html            Interactive product preview
tests/                Dependency-free Node tests
```

## Checks

```sh
npm test
npm run check
```

## Chrome notes

- Chrome extensions cannot use iOS Screen Time APIs. This version gates websites in Chrome tabs instead of native iPhone apps.
- Time is counted while the visit’s tab is active and its window is focused. Switching away pauses the timer.
- The extension is intentionally a pause and reflection tool, not a security boundary or a parental-control solution.
- Clearing browser extension data or resetting Threshold removes the local journal and settings.

This is an independent implementation and is not affiliated with Boston Children’s Hospital or the original Threshold/Archie apps.
