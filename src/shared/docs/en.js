module.exports = [
  {
    "id": "getting-started",
    "title": "Getting started",
    "body": "For a private installation, open Local Docker stack in Setup. Use port 8765 for Core and 8084 for Command Center by default. Desktop generates `CORE_SECRET_KEY` and `BLASTO_NODE_TOKEN` in the private `.env` file. Upgrades preserve these credentials. To supply an API token to Core, set `CORE_API_TOKEN`. Choose HTTP on localhost or HTTPS with Caddy. The default worker uses host CLI sessions. If billing pauses work, renew the license and check again.\n## Prepare the machine\nInstall the package for your operating system and open Blasto Node. Have your Blasto Core URL and an account token or an unused node join token ready. Use a separate token for each profile.\n## Register your first node\nChoose AI Worker Mode for an inference server or Regular Compute Node for a workspace. Start with concurrency 1. Add a label such as `studio` so you can recognize the machine in Core.\nContinue to the connection step. Test the URL, choose your credential type and register. Check the node ID before you install the optional login service.\n## Verify the connection\nSelect Start node now. Wait until the dashboard shows Connected and a recent heartbeat. Open the fleet in Core and compare the ID. Close the window to keep the tray running or choose Quit to exit."
  },
  {
    "id": "ai-worker-mode",
    "title": "AI Worker Mode and model discovery",
    "body": "## Discover local models\nStart Ollama, vLLM or llama.cpp and load a model first. Auto-detect checks loopback ports 11434, 8000 and 8080. It prefers a server with models. Choose a different backend manually to override it.\nOllama lists models at `/api/tags`. For an OpenAI-compatible backend, enter the base URL and select Check models. The probe reads `/v1/models` without credentials. Keep API keys out of URLs.\n## Make inference reachable\nA loopback URL works when Core runs on this machine. For remote Core use a protected address reachable from Core. Confirm the model name and port from that network before registration.\n## Adjust capacity\nStart with one active request. Increase concurrency only after checking GPU memory and latency. Each heartbeat refreshes the model list. An unreachable server advertises an empty list until the next successful probe."
  },
  {
    "id": "compute-node-mode",
    "title": "Regular Compute Node workspace and providers",
    "body": "## Select a workspace\nChoose a writable folder on a disk with room for project files. Use a dedicated workspace, separate from personal files and credentials. The disk card uses this volume. Keep removable drives mounted while reporting.\n## Describe capacity\nEnter provider identifiers used by your Core installation, separated by commas. Check spelling with the fleet administrator. Labels such as `linux, build` help identify suitable nodes. Only advertise providers actually available on this machine.\nMaximum concurrency limits the slots reported to Core. Start at 1, observe CPU and RAM, then save a higher value in Settings if capacity allows.\n## Understand the runtime\nThe desktop runtime registers the worker and reports health. Job claiming and execution require a separate executor. Active jobs counts only local work tracked here. Switching profiles stops the current loop."
  },
  {
    "id": "account-connection",
    "title": "Account connection and tokens",
    "body": "## Verify the destination\nCheck the hostname before sending a token. Use HTTPS for remote Core or HTTP on loopback. Test connection checks capabilities and health. A successful test confirms reachability only.\n## Browser sign-in\nSign in with browser opens Core in your default browser. On deployments with desktop SSO, allow the return to Blasto Node. The state expires in five minutes and works once. Start again if you switched profiles or restarted.\n## Paste a token\nIf the browser stays on Core, create a personal account token there. Select Account token, paste it and register. Blasto Node verifies the account and requests a separate token for the selected role.\nIf an administrator supplied a node join token, choose that type instead. Paste only the token, without a command or Bearer prefix. A token bound to another node ID or role will fail."
  },
  {
    "id": "service-security",
    "title": "Login service and security",
    "body": "## Install for your user\nIn the packaged app choose automatic login start and Install service. macOS uses a LaunchAgent, Windows a scheduled task and Linux a systemd user unit. Sign out and back in to check the tray. Linux requires a graphical user session with a working user bus.\n## Protect credentials\nThe system key store protects node tokens. If secure storage is unavailable, register again after quitting. Settings include workspace paths, endpoints and labels in plain text. Keep secrets out of these fields and help questions.\n## Retire a machine\nStop halts heartbeats until you start again. Disable automatic start or uninstall the service before moving the app. To revoke access, provide a management account token in Settings and confirm the ID. Disconnect locally removes the saved token only. Repeat for the other profile if used."
  },
  {
    "id": "troubleshooting",
    "title": "Troubleshooting connection errors",
    "body": "## Heartbeat errors\nFilter the live log by Error and compare the last heartbeat with the system clock. Check network access, certificate trust and workspace availability. Restart after correcting the issue. A stopped node can remain visible until the Core timeout.\n## Registration fails\nFor 401 or 403 check the token type, role and management permissions. For 409 check whether another token owns the ID. Revoke stale registrations in Core before retrying. Never share tokens with support.\n## Missing models or help\nFor an empty list, open the model listing URL locally and check the JSON response. Remove duplicate path suffixes. Warnings indicate a failed probe even when Core remains connected.\nIf help returns local excerpts, Core may be offline or lack the help route. Open a cited guide to read the full procedure. Copy the filtered log before quitting if you need support."
  }
]
