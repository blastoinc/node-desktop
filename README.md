# Blasto Node

Blasto Node connects a desktop machine to Blasto Core as an AI model server or compute worker. It runs in the signed-in user's graphical session on macOS, Windows and Linux.

## Connect a machine

1. Install the package for your platform. Choose AI Worker Mode and check the discovered models, or choose Regular Compute Node and select a workspace and provider names.
2. Enter the trusted Core base URL. Use HTTPS for remote servers. Test the connection. Choose an account token to verify and mint a role-specific credential, or paste an unused node join token.
3. Install the optional login service and start the node. Check the heartbeat time and ID against Core. Closing the window leaves the tray active. Quit ends the process.
4. Open Guides with CmdOrCtrl+/ or the help assistant with CmdOrCtrl+Shift+H. Questions and matched guide text go to the configured Core when connected. Offline answers use the bundled guides.

Each mode has an independent ID and token. Switching stops the previous heartbeat. Saving a registered profile updates its advertisement. Remote Core needs network access to the advertised AI URL. Compute registration reports capacity and health. This client does not claim jobs, execute commands or start inference servers.

## Compatibility and security

Browser login opens the Core base page with `state` and `redirect_uri`. Desktop SSO deployments must return `blasto-node://auth/callback?state=…&token=…` within five minutes. On Core versions that only issue browser sessions, use the GUI token option. Help falls back locally on missing routes. Model registration includes Core's endpoint_url field. Worker reports include nested telemetry.

Only the node token is retained. Electron safeStorage encrypts it when supported by the OS. Without a secure key store the token stays in memory and a new ID is allocated on relaunch. Revoke old registrations in Core. Use Settings to revoke with a management credential or disconnect locally. Keep secrets out of labels and paths.

## Repository

CommonJS main modules own networking, storage, native services and telemetry. The sandboxed renderer uses a small IPC bridge. The frozen English and Spanish guides ship with the app. See [release instructions](docs/DESKTOP_RELEASE.md) and [service contract](spec/service.json).

Node 22 or newer is required. GitHub Actions installs dependencies, runs syntax and branding checks, runs the Node test suite and packages all three platforms. Keep local checks to `node scripts/generate-icons.js` and `node scripts/check-syntax.js`.
