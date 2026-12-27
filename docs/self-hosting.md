# Self-hosting Blasto Node

## Existing Core

Open-source [core-safety](https://github.com/blastoinc/core-safety) is always on in front of every Blasto Core deployment. It runs in enforce mode, blocks serious public safety harms and fails closed on content requests. Worker registration and task claims use the fast path. The gateway screens task prompts and reports.

Follow the setup checklist in Core, then enter your self-hosted Blasto URL and choose Sign in with Blasto Core. That action opens the entered URL in the system browser so the password manager can fill the customer host. Core signs you in there and hands a single-use code back to Blasto Node as the built-in app client `node-desktop`, so Core needs a version that has this client. If your Core requires a second factor, complete it in the browser. It lasts at most 12 hours, then sign in again to make account changes. A bare hostname becomes HTTPS. HTTP is allowed for localhost and 127.0.0.1. Blasto Node does not ship a hosted default URL. Sign in with QR code shows a scannable code for the Blasto mobile app. More options can sign in with a username and password. Workers, Docker, Node, VPS, AWS and Kubernetes deployments use the same v1 endpoints. Keep any base path and omit the final `/api`. Use HTTPS for public hosts. For example, with public DNS and ports 80 and 443 available, a Caddy site can obtain a public certificate automatically. Configure the Let's Encrypt ACME issuer on the server if required.

```Caddyfile
core.example.org {
    reverse_proxy 127.0.0.1:8080
}
```

HTTP is limited to localhost and loopback addresses for Core. The separate inference backend setting also supports LAN HTTP. Never disable TLS verification. After sign-in, the account is stored for the other Blasto desktop apps. Use the account menu to switch accounts, link a mobile device with a QR code, or sign out.

When Core runs on localhost, it stores files in its own local folder. You do not need a File Server Node for that default path. Choose File Server Node in Setup only when you want a split-out storage machine with its own folder. Register more than one File Server Node when Core should spread file work across those disks.

On macOS and Linux, a compute node can run jobs for this Core. Select Run jobs on this computer in Setup or Settings. Desktop starts its built-in worker with --control-plane, --node-id and --execute, and passes the node token only through the environment. The worker stops when you pause or remove the connection, when Core refuses the token, or when Desktop quits. A short network problem does not stop it, because it renews its own leases. To serve several Cores from one computer, choose Connect another Vibe on the dashboard. Each connection needs its own folder.

## Local deployment prerequisites

Desktop uses the local service definitions from Blasto Core #39.

* Install Docker with Compose v2 on the same machine. Use a trusted local Docker daemon and a trusted PATH. Sign in to Docker Hub beforehand or supply DOCKERHUB_USERNAME and DOCKERHUB_TOKEN to Desktop. Login uses standard input and Docker's credential store.
* Supply BLASTO_LICENSE_KEY and the trusted issuer’s LICENSE_ED25519_PUBLIC_KEY to Core. Core verifies the Ed25519 license and enforces billing. Never supply a signing key.
* Reserve port 8765 for Core and 8081 through 8085 for Admin, Bots, Pulse, Command Center and Vibe respectively. Override the Core host port with BLASTO_PORT.
* Host mode uses the worker that comes with the app. When you start Desktop from source, install the `blasto-node` command on PATH instead. The `blasto` compiler is a separate program and has no worker. Docker mode uses blastoinc/core-worker:latest by default. Never run untrusted jobs with host access.

## Local credentials

Desktop generates `CORE_SECRET_KEY` and a dedicated `BLASTO_NODE_TOKEN` for node `local` in the stack’s private `.env` file. On upgrade, Desktop keeps the existing values. It checks `CORE_SECRET_KEY` first, then `FOREMAN_SECRET_KEY`, then `BLASTO_SECRET`. It checks `BLASTO_NODE_TOKEN` before `FOREMAN_NODE_TOKEN` and adds the `local.` prefix to older bare tokens. Desktop saves only the current names for these two settings.

To pass an API token to Core, set `CORE_API_TOKEN`. If it is empty or unset, Compose uses `FOREMAN_API_TOKEN`. Core receives the selected value under both names for compatibility with older images.

## Start and renew

Open Setup, expand Local Docker stack, then start the services. Alternatively launch the desktop executable with `--local-stack`. Core defaults to http://localhost:8765 and Command Center to http://localhost:8084. Both local modes use BLASTO_LOCAL_MODE=true. Select HTTPS or set BLASTO_LOCAL_TLS=true for https://core.localhost on ports 80 and 443. Caddy uses internal TLS. Verify the CA fingerprint before approving system trust. This grants broad trust on the machine. The helper uses macOS Keychain, Windows certutil or Debian-style pkexec and update-ca-certificates. Some browsers require a separate trust import. Disconnect an existing local worker before changing its Core URL. When this computer already works for another Core, the local worker gets a connection of its own and both keep running.

Caddy publishes only on IPv4 loopback. It routes /api/ to Core and opens Command Center in the default browser after discovery. The default host worker uses the signed-in user's home and CLI sessions. Sign in to Claude, Codex and other installed CLIs as that user. Set BLASTO_WORKER_MODE=docker for an isolated worker with a shared workspace and no host OAuth directories. Both modes forward API keys with the suffix _API_KEY for ANTHROPIC, OPENAI, XAI, GEMINI, GOOGLE, GROQ, MISTRAL, FIREWORKS, DEEPSEEK, OPENROUTER, AZURE_OPENAI, TOGETHER. They also forward AWS_BEARER_TOKEN_BEDROCK. Availability depends on the worker and installed tools. Docker administrators can inspect container environments. Clear the worker checkbox or set BLASTO_ENABLE_LOCAL_WORKER=false to skip automatic registration and execution.

Desktop starts the worker after a successful authenticated heartbeat. Both modes use the loopback control plane with --node-id local --execute. For this local worker, Desktop stops execution on revocation, heartbeat failure or 45 seconds without refresh.

HTTP 402 with LICENSE_SUSPENDED stops the worker. Open Blasto Admin to manage the license, then check again. Retry setup if registration was interrupted. No volumes or profiles are deleted. Follow the setup checklist in Core. Blasto Node only connects this computer.

Desktop stores Compose configuration, a private .env containing persistent bootstrap secrets, the workspace and the public CA certificate in local-stack under Electron userData. Protect this directory and Docker volumes. Quit Desktop to stop its worker. To stop services without deleting data, run `docker compose -p blasto-local -f compose.json --profile local-https stop` in that directory. Remove the trusted CA from the operating system when retiring the deployment.
