# Blasto Node

Follow [AGENTS.md](AGENTS.md) and the BlastoSpec v5 files [spec/service.blastospec](spec/service.blastospec) and [spec/i18n.blastospec](spec/i18n.blastospec). Use the locked Concept 06 light and Concept 03 dark palettes, honor `theme_preference` (`system`, `light` or `dark`), and support English and Spanish across the tray, menu and renderer. Use the release workflow described in [DESKTOP_RELEASE.md](docs/DESKTOP_RELEASE.md).

Customer packages contain compiled output only. `scripts/bundle-app.js` builds the minified app in `dist-app/`, and `scripts/verify-compiled.js` must pass before any upload. Never ship raw source, source maps, tests, specs, scripts or `node_modules`.

Keep local installation additive to v1. Blasto Node is free: add no license key, plan, limit or billing check, and call no host that Blasto runs. Send no hardware ID and nothing else that identifies the computer. Downloads and updates come only from GitHub Releases, with the constant update ID in `src/main/updater.js`. Retain customer data and keep credentials in the main process. Follow [self-hosting](docs/self-hosting.md) and keep both locales and frozen guides aligned with formal usted Spanish and no em dashes. Leave tests, installs and packaging to GitHub Actions.
