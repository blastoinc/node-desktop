# Blasto Node development

Keep Electron isolated and sandboxed. Limit privileged work to validated main-process commands. Never log tokens or include secrets in renderer state. Maintain additive compatibility with Blasto Core.

Use CommonJS and built-in Node APIs. Update both locales, frozen guides and the BlastoSpec v5 files under [spec/](spec/), including [spec/service.blastospec](spec/service.blastospec), [spec/i18n.blastospec](spec/i18n.blastospec) and the module specs for core-client, auth, store, runtime, local-stack, backend-probe, service-installer, help, desktop, telemetry and packaging. Keep guide identifiers stable and preserve placeholder counts. Include unit tests for changes to the wire contract or native service definitions.

Customer packages contain compiled output only. `scripts/bundle-app.js` builds the minified app in `dist-app/`, and `scripts/verify-compiled.js` must pass before any upload. Never ship raw source, source maps, tests, specs, scripts or `node_modules`. Resolve runtime files through `src/main/paths.js` so they work from both `src/` and `dist-app/`.

Only generate icons and check syntax locally. Dependency installation, tests and packaging run on GitHub Actions.

Keep local installation additive to v1. Require Ed25519 authorization before managed execution. Stop on billing suspension, retain customer data and keep credentials in the main process. Follow [self-hosting](docs/self-hosting.md) and keep both locales and frozen guides aligned with formal usted Spanish and no em dashes. Leave tests, installs and packaging to GitHub Actions.

## Core safety

Open-source [core-safety](https://github.com/blastoinc/core-safety) is always on in front of every Blasto Core deployment. It runs in enforce mode, blocks serious public safety harms and fails closed on content requests. Worker registration and task claims use the fast path. The gateway screens task prompts and reports.
