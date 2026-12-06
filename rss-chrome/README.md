# rss-chrome

RssReader Companion — a Manifest V3 Chrome extension that polls the backend
for unread items and alerts you with a badge, a sound, and a desktop
notification.

Full documentation: [docs/chrome-extension.md](../docs/chrome-extension.md) in
the repository root.

Quick reference:

```bash
npm test    # node --test test/ (no browser needed, chrome API is mocked)
```

Install: `chrome://extensions` → Developer mode → **Load unpacked** → select
this directory, then configure the backend/frontend URLs and the profile in
the extension options.
