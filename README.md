# Blasto Node

Blasto Node connects a desktop machine to Blasto Core as any combination of AI model server, compute worker and file server. It runs in the signed-in user's graphical session on macOS, Windows and Linux.

Blasto Node is free, with no license key, plan or limit. AI providers and hosting companies may still charge you for what your node uses.

## Connect a machine

1. Follow the setup checklist in Blasto Core. In Setup, open that checklist. Blasto Node looks for a local model server and otherwise starts as a compute worker. File Server Node stays off until you select it. When Core runs on localhost, it stores files locally with no extra setup.
2. Enter your self-hosted Blasto URL and choose Sign in with Blasto Core. A bare hostname becomes HTTPS. HTTP is allowed for localhost and 127.0.0.1. The last URL is remembered. One sign-in is shared across Blasto desktop apps. Sign in with QR code uses the Blasto mobile app. More options can sign in with a username and password.
3. Install the optional login service and start the node. Check the status line and ID against Core. After that, every connection starts each time the app opens, also at login. Closing the window leaves the tray active. Quit ends the process. The app [updates itself](docs/DESKTOP_RELEASE.md#automatic-updates) when it starts. To look for a new version at any time, choose **Check for updates** in the Blasto Node menu or the tray menu. In Settings, choose System, Light or Dark appearance. The default follows the operating system and the choice is cached locally so launch does not flash the wrong theme.
4. Open Guides with CmdOrCtrl+/ or the help assistant with CmdOrCtrl+Shift+H. Questions and matched guide text go to the configured Core when connected. Offline answers use the bundled guides.

On the dashboard, open **Manage node types**, choose another type, complete Setup and start it. Repeat to run all three. Choose separate folders for compute and storage. Each type has its own Core ID, token and heartbeat. Start and Stop control the selected type. Pause controls the entire connection. After an upgrade, start any previously inactive types you want to run together.

Saving a registered profile updates its advertisement. Remote Core needs network access to the advertised AI URL. Compute registration reports capacity and health. With Run jobs on this computer selected, nodes on macOS, Windows and Linux also start the job worker that comes with the app. Jobs use Git and the coding tools on the computer. Other profiles report telemetry only. Managed local profiles delegate jobs to the local worker. The local worker uses this computer by default. Set BLASTO_WORKER_MODE=docker for an isolated worker.

## Connect several Vibes

A node pairs with the Core behind a Vibe, so Vibes on the same Core already share it. To serve Vibes on different Cores, choose Connect another Vibe on the dashboard and sign in to each one. Every connection keeps its own node ID, token, folder and worker process, and all of them run at the same time. Switching accounts changes which connection is on screen and leaves the others running. Pause, open or remove each one under Connected Vibes. A pause lasts until you start the connection or the app starts again. Removing a connection keeps its folder and its registration in Core.

The folders keep the files of each connection apart. They do not isolate jobs, because every worker runs as the signed-in user. Connect only Vibes you trust. Job limits apply to each connection, not to the computer as a whole.

## Compatibility and security

Browser login opens the Core base page with `state` and `redirect_uri`. Desktop SSO deployments must return `blasto-node://auth/callback?state=…&token=…` within five minutes. Help falls back locally on missing routes. Model registration includes Core's endpoint_url field. Worker reports include nested telemetry. Registration sends nothing that identifies the computer.

The signed-out screen asks only for the self-hosted Blasto URL. Sign in with Blasto Core opens that URL in the system browser. Saved accounts live in the shared Blasto account file so the other Blasto desktop apps restore the same login. An account that another app signed in needs one sign-in here before it can register a node. The account menu switches between accounts and their connections, adds another account, links a mobile device with a QR code, or signs out. Only the node token is retained in this app. Electron safeStorage encrypts it when supported by the OS. Without a secure key store the token stays in memory and a new ID is allocated on relaunch. Shared account tokens use AES-256-GCM in that shared file. Revoke old registrations in Core. Use Settings to revoke with a management credential or disconnect locally. Keep secrets out of paths. Blasto Node connects only to the Core you enter and to github.com for updates. The update check sends no ID of you or this computer.

## Repository

CommonJS main modules own networking, storage, native services and telemetry. The sandboxed renderer uses a small IPC bridge. The frozen English and Spanish guides ship with the app. See [release instructions](docs/DESKTOP_RELEASE.md), [code signing setup](docs/CODE_SIGNING.md) and [service contract](spec/service.blastospec).

Node 22 or newer is required. The job worker comes from Blasto Core as compiled Python in `vendor/worker`. See [the worker](docs/DESKTOP_RELEASE.md#the-worker) to update it. GitHub Actions installs dependencies, runs syntax and branding checks, runs the Node test suite and packages all three platforms. Keep local checks to `node scripts/generate-icons.js` and `node scripts/check-syntax.js`.

## Self-hosting

Enter a Workers URL or any trusted HTTPS Core base URL, including deployments behind a reverse proxy on AWS, Kubernetes or a VPS. For a local installation, see [setup and prerequisites](docs/self-hosting.md) before choosing **Setup > Local Docker stack** or launching with `--local-stack`. The stack uses the public images at `ghcr.io/blastoinc` and needs no license key. Commercial use is governed by [LICENSE](LICENSE).
