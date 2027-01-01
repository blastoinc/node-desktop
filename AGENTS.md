# Blasto Node development

Keep Electron isolated and sandboxed. Limit privileged work to validated main-process commands. Never log tokens or include secrets in renderer state. Maintain additive compatibility with Blasto Core.

Use CommonJS and built-in Node APIs. Update both locales, frozen guides and the BlastoSpec v5 files [spec/service.blastospec](spec/service.blastospec) and [spec/i18n.blastospec](spec/i18n.blastospec) together. Keep guide identifiers stable and preserve placeholder counts. Include unit tests for changes to the wire contract or native service definitions.

Customer packages contain compiled output only. `scripts/bundle-app.js` builds the minified app in `dist-app/`, and `scripts/verify-compiled.js` must pass before any upload. Never ship raw source, source maps, tests, specs, scripts or `node_modules`. Resolve runtime files through `src/main/paths.js` so they work from both `src/` and `dist-app/`.

Only generate icons and check syntax locally. Dependency installation, tests and packaging run on GitHub Actions.

Keep local installation additive to v1. Blasto Node is free: add no license key, plan, limit or billing check, and call no host that Blasto runs. Send no hardware ID and nothing else that identifies the computer. Downloads and updates come only from GitHub Releases, with the constant update ID in `src/main/updater.js`. Retain customer data and keep credentials in the main process. Follow [self-hosting](docs/self-hosting.md) and keep both locales and frozen guides aligned with formal usted Spanish and no em dashes. Leave tests, installs and packaging to GitHub Actions.
