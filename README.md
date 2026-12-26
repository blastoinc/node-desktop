# Blasto Node

Blasto Node connects a desktop machine to Blasto Core as an AI model server, compute worker or optional file server. It runs in the signed-in user's graphical session on macOS, Windows and Linux.

## Connect a machine

Open-source [core-safety](https://github.com/blastoinc/core-safety) is always on in front of every Blasto Core deployment. It runs in enforce mode, blocks serious public safety harms and fails closed on content requests. Worker registration and task claims use the fast path. The gateway screens task prompts and reports.

1. Install the package for your platform. Choose AI Worker Mode and check the discovered models, choose Regular Compute Node and select a workspace and provider names, or choose File Server Node and select a storage folder. File Server Node stays off until you select it. When Core runs on localhost, it stores files locally with no extra setup.
2. Enter the trusted Core base URL. Use HTTPS for remote servers. Test the connection. Choose an account token to verify and mint a role-specific credential, or paste an unused node join token.
3. Install the optional login service and start the node. Check the heartbeat time and ID against Core. Closing the window leaves the tray active. Quit ends the process. In Settings, choose System, Light or Dark appearance. The default follows the operating system and the choice is cached locally so launch does not flash the wrong theme.
4. Open Guides with CmdOrCtrl+/ or the help assistant with CmdOrCtrl+Shift+H. Questions and matched guide text go to the configured Core when connected. Offline answers use the bundled guides.

Each mode has an independent ID and token. Switching stops the previous heartbeat. Saving a registered profile updates its advertisement. Remote Core needs network access to the advertised AI URL. Compute registration reports capacity and health. Ordinary profiles report telemetry only. Managed local profiles delegate jobs to a licensed worker.

## Compatibility and security

Browser login opens the Core base page with `state` and `redirect_uri`. Desktop SSO deployments must return `blasto-node://auth/callback?state=…&token=…` within five minutes. On Core versions that only issue browser sessions, use the GUI token option. Help falls back locally on missing routes. Model registration includes Core's endpoint_url field. Worker reports include nested telemetry. Registration may include an optional `machine_hash`. Desktop reads the OS hardware UUID locally, hashes it, and never sends the raw identifier. If this computer already used Blasto Free with another account, sign in to that account or see plans. A daily free limit resets at midnight UTC.

For manual connections, only the node token is retained. Electron safeStorage encrypts it when supported by the OS. Without a secure key store the token stays in memory and a new ID is allocated on relaunch. Revoke old registrations in Core. Use Settings to revoke with a management credential or disconnect locally. Keep secrets out of labels and paths.

## Repository

CommonJS main modules own networking, storage, native services and telemetry. The sandboxed renderer uses a small IPC bridge. The frozen English and Spanish guides ship with the app. See [release instructions](docs/DESKTOP_RELEASE.md), [code signing setup](docs/CODE_SIGNING.md) and [service contract](spec/service.blastospec).

Node 22 or newer is required. GitHub Actions installs dependencies, runs syntax and branding checks, runs the Node test suite and packages all three platforms. Keep local checks to `node scripts/generate-icons.js` and `node scripts/check-syntax.js`.

## Self-hosting

Enter a Workers URL or any trusted HTTPS Core base URL, including deployments behind a reverse proxy on AWS, Kubernetes or a VPS. For a local installation, see [setup and prerequisites](docs/self-hosting.md) before choosing **Setup > Local Docker stack** or launching with `--local-stack`. This integration requires compatible private images and a signed worker grant. Commercial use is governed by [LICENSE](LICENSE).
