# Chrome Extension (rss-chrome)

**RssReader Companion** — a Manifest V3 extension that watches the unread
counter of a RssReader profile and alerts you when new items arrive.

The extension is read-only: it only calls `GET /rss/unread-count/{userId}`.
It never changes feeds, items, or settings on the backend.

## Features

- **Unread badge** on the toolbar icon, updated on every poll.
- **Notification sound** when the unread count grows (optional, 14 built-in
  sounds, adjustable volume).
- **Desktop notification** with the number of new items (optional).
- **One click opens the reader**: the toolbar action focuses or creates a tab
  with the configured frontend URL.
- **Options page** with connection settings, profile selection, a manual
  "Check now" button, and a status panel (last check time, last unread count,
  last error).

## Installation

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top right corner).
3. Click **Load unpacked** and select the `rss-chrome` directory.
4. Open the extension options (right-click the icon → Options, or the
   "Options" link on the extensions page) and configure:

| Field            | Meaning                                             | Default              |
|------------------|-----------------------------------------------------|----------------------|
| Backend URL      | Base URL of the backend, e.g. `http://localhost:8080` | empty (must be set) |
| Frontend URL     | URL opened by the toolbar action                    | empty (must be set)  |
| Profile          | Which profile's unread count to watch (fetched from `GET /user/find`) | none |
| Poll interval    | Minutes between polls (1–60)                        | 1                    |
| Sound            | Enable/disable + sound file + volume (0–100)        | on, `beep.mp3`, 60   |
| Notifications    | Enable/disable desktop notifications                | on                   |

The backend and frontend URLs are intentionally empty by default: the extension
cannot guess where the stack runs. Polling stays idle (badge cleared) until a
backend URL and a profile are set.

## How it works

```
chrome.alarms ("rss-chrome:poll", every pollMinutes)
   │
   ▼
background service worker (src/background.js)
   │  GET {backendUrl}/rss/unread-count/{userId}
   │
   ├── unread grew since last poll?
   │     ├── play sound  → offscreen document (src/offscreen.html)
   │     └── notification (if enabled)
   │
   └── set badge = unread count
```

- MV3 service workers cannot play audio, so sound is delegated to an
  **offscreen document** (`src/lib/offscreen.js`, `src/lib/sound.js`).
- Settings live in `chrome.storage.local` under `settings`
  (`src/lib/settings.js`); every value is normalized on load (URLs validated,
  integers clamped), so a rejected input never masquerades as a saved setting.
- The Options page can trigger an immediate poll via the
  `rss-chrome:poll-now` message; the response always includes the fresh
  settings so the status panel shows the new badge state and errors.
- On install/startup the alarm is synchronized with the configured interval
  and one poll runs immediately.

## Source layout

```
rss-chrome/
├── manifest.json        # MV3 manifest (permissions: storage, alarms,
│                        #   notifications, offscreen, tabs)
├── icons/               # Toolbar and store icons
├── media/               # Notification sounds (mp3)
└── src/
    ├── background.js    # Service worker: alarms, polling, badge, messages
    ├── offscreen.html/js# Audio playback host
    ├── options.html/js/css # Options page
    └── lib/
        ├── settings.js  # Defaults, normalization, chrome.storage access
        ├── sound.js     # Sound requests to the offscreen document
        ├── offscreen.js # Offscreen document lifecycle
        ├── notify.js    # Desktop notifications + click handling
        └── tabs.js      # Focus-or-create tab logic
```

## Tests

Unit tests run with the built-in Node test runner (no browser needed):

```bash
cd rss-chrome
npm test        # node --test test/
```

`test/mocks/chrome-mock.js` provides a minimal `chrome` API mock, so the
modules are tested in plain Node. Covered areas: settings normalization, badge
transitions, notification behavior, tab handling.

## Compatibility

- Chrome 116+ (offscreen documents requirement).
- Any Chromium-based browser accepting MV3 unpacked extensions.
