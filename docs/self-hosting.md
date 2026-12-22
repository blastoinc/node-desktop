# Self-hosting Blasto Node

## Existing Core

Enter the trusted base URL in Setup. Workers, Docker, Node, VPS, AWS and Kubernetes deployments use the same v1 endpoints. Keep any base path and omit the final `/api`. Use HTTPS for public hosts. For example, with public DNS and ports 80 and 443 available, a Caddy site can obtain a public certificate automatically. Configure the Let's Encrypt ACME issuer on the server if required.

```Caddyfile
core.example.org {
    reverse_proxy 127.0.0.1:8080
}
```

HTTP is limited to localhost and loopback addresses for Core. The separate inference backend setting also supports LAN HTTP. Never disable TLS verification.

## Local deployment prerequisites

This repository contains the Desktop integration. The following private image names, ports, bootstrap variables and grant format are integration assumptions. Confirm compatibility with the image publisher before rollout.

* Install Docker with Compose v2 on the same machine. Use a trusted local Docker daemon and a trusted PATH. Sign in to Docker Hub beforehand or supply DOCKERHUB_USERNAME and DOCKERHUB_TOKEN to Desktop. Login uses standard input and Docker's credential store.
* Supply BLASTO_LICENSE_KEY for Core and BLASTO_LICENSE_PUBLIC_KEY as the trusted issuer's PEM Ed25519 public key for Desktop. Obtain the public key from the publisher independently of Core. Never supply a signing key. Core must independently verify the commercial license and enforce billing on every job.
* The installer expects blastoinc/core:latest on port 8080 with persistent storage at /data, blastoinc/command-center:latest on port 80 using BLASTO_CORE_URL, and caddy:2. Core must accept BLASTO_SECRET and provision BLASTO_NODE_TOKEN as a reusable worker credential for v1 registration and heartbeat. Reserve this token for the local worker.
* Install the publisher's foreground blasto-worker executable on PATH for host mode, or provide access to blastoinc/worker:latest for Docker mode. It must attach to the registered BLASTO_NODE_ID using BLASTO_NODE_TOKEN, BLASTO_CORE_URL and BLASTO_WORKSPACE, honor revocation and suspension immediately, and terminate jobs when supervision ends. Desktop does not implement a job protocol. Never run untrusted jobs with host access.

## Start and renew

Open Setup, expand Local Docker stack, then start the services. Alternatively launch the desktop executable with `--local-stack`. Leave port 80 free for http://localhost with BLASTO_LOCAL_MODE=true. Select HTTPS or set BLASTO_LOCAL_TLS=true for https://core.localhost on port 443. Caddy uses internal TLS. Verify the CA fingerprint before approving system trust. This grants broad trust on the machine. The helper uses macOS Keychain, Windows certutil or Debian-style pkexec and update-ca-certificates. Some browsers require a separate trust import. Disconnect an existing worker before changing its Core URL.

The gateway publishes only on IPv4 loopback. It routes /api/ to Core and opens Command Center in the default browser after discovery. The default host worker uses the signed-in user's home and CLI sessions. Sign in to Claude, Codex and other installed CLIs as that user. Set BLASTO_WORKER_MODE=docker for an isolated worker with a shared workspace and no host OAuth directories. Both modes forward API keys with the suffix _API_KEY for ANTHROPIC, OPENAI, XAI, GEMINI, GOOGLE, GROQ, MISTRAL, COHERE, DEEPSEEK, OPENROUTER, AZURE_OPENAI, TOGETHER and PERPLEXITY. Availability depends on the worker and installed tools. Docker administrators can inspect container environments. Clear the worker checkbox or set BLASTO_ENABLE_LOCAL_WORKER=false to skip automatic registration and execution.

Managed execution requires a heartbeat worker_grant object with base64url payload and signature. The signature covers the decoded JSON bytes. Claims must include aud equal to blasto-worker, matching node_id, active status and exp in Unix seconds. Desktop stops execution on heartbeat failure, expiry or after 45 seconds without refresh. Older Core deployments can still use ordinary telemetry profiles.

HTTP 402 with LICENSE_SUSPENDED and suspended_unpaid stops the worker. Use Renew license to open the supplied HTTPS billing page, then check again. Retry setup if registration was interrupted. No volumes or profiles are deleted.

Desktop stores Compose configuration, a private .env containing persistent bootstrap secrets, the workspace and the public CA certificate in local-stack under Electron userData. Protect this directory and Docker volumes. Quit Desktop to stop its worker. To stop services without deleting data, run `docker compose -p blasto-local -f compose.json stop` in that directory. Remove the trusted CA from the operating system when retiring the deployment.
