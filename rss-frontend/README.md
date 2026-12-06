# rss-frontend

React single-page application for RssReader: the reader UI, profile management,
and settings.

Full documentation: [docs/frontend.md](../docs/frontend.md) in the repository root.

Quick reference:

```bash
npm install
npm run dev        # dev server on http://localhost:5173 (backend expected on :8080)
npm test           # Vitest, tests live in test/ (outside src/)
npm run lint       # ESLint incl. layer-boundary rules
npm run build      # tsc -b + vite build → dist/
```

Layout: `src/app` (shell), `src/features` (pages), `src/shared` (api, stores,
i18n, UI kit). Tests mirror `src/` inside `test/`.
