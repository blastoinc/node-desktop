# Desktop releases

1. Set the package version and review frozen guides, locale parity and protocol changes. Generate icons with `node scripts/generate-icons.js` and check sources with `node scripts/check-syntax.js`. Include the generated assets in the release commit and merge it to `main`.
2. Check the verify and package jobs on GitHub Actions. CI packages are always unsigned. CI also opens each packaged app and keeps pictures of its window as `Window-*` artifacts. Both workflows bundle the app into `dist-app/` and stop before uploading if a package contains source, source maps, tests or specs.
3. Configure [code signing](CODE_SIGNING.md) once for each platform. Keep certificates, keys and passwords out of source control.
4. Open **Actions > Desktop release > Run workflow** on `main`.

| Option | Default | Result |
| --- | --- | --- |
| **draft_release** | Off | Saves the signed packages, `SHA256SUMS`, `SHA256SUMS.asc` and `blasto-release-key.asc` in a draft GitHub Release named after the package version. |

The workflow always signs and verifies every package. It fails if any signing secret or variable is missing. With **draft_release** off, it keeps the signed packages as workflow artifacts. Pushing a `v*` tag that matches the package version also starts a signed build and fails closed if a credential is missing.

5. Download the packages for macOS (arm64 and x64 DMG and ZIP), Windows (x64 NSIS) and Linux (x64 AppImage and deb). On each target OS check the signature, fresh registration, browser callback on a compatible deployment, each mode, offline help, English and Spanish menus, login startup after signing out, service removal and revocation. Keep the AppImage in a stable location. Confirm both macOS architectures and all assets.
6. Publish the draft. This creates the version tag on the commit that was built. Then follow [public downloads](#public-downloads).

For rollback, keep the previous release available, withdraw affected installers and reinstall the previous package. Disable the login service before changing the executable path.

## The worker

The macOS, Windows and Linux apps carry the `blasto-node` worker from Blasto Core and a Python of its own, so people install nothing else from Blasto to run jobs. Jobs still use Git and the coding tools on the computer.

- `vendor/worker` holds the compiled worker, its Core commit and its SHA-256. Core is private, so builds use this copy and need no access to it.
- `scripts/bundle-worker.js` downloads Python and three packages from pinned addresses, checks each SHA-256, adds the worker and leaves only compiled files in `build/worker`.
- CI and signed builds run one job with the worker inside the packaged app.

To ship a newer worker, check out the Core commit you want and run the command below with Python 3.13. Commit both files with a new app version. The worker updates only with the app, which [updates itself](#automatic-updates).

```sh
python3.13 scripts/vendor-worker.py ../core
```

Intel Macs use cryptography 48.0.1, the last release built for them. Its known problems are in X.509 path checks and PKCS#7 decryption. The worker uses neither, and a test fails if that changes.

## Public downloads

This repository is private, so customers cannot download from its GitHub Releases. Keep those releases as the internal record of what was built, signed and approved. Never put a GitHub token in a public link or in the app.

Customers download from a public Cloudflare R2 bucket:

| Part | Value |
| --- | --- |
| Bucket | `blasto-downloads`, used only for public files |
| Address | `https://downloads.blasto.dev`, connected as the bucket's custom domain |
| Current version | `/node-desktop/latest/Blasto-Node-mac-arm64.dmg`, `Blasto-Node-mac-x64.dmg`, `Blasto-Node-windows-x64.exe`, `Blasto-Node-linux-x64.AppImage` and `Blasto-Node-linux-x64.deb` |
| Every version | `/node-desktop/v1.0.0/Blasto-Node-1.0.0-arm64.dmg` and so on, with `SHA256SUMS` and the signatures |

Blasto Vibe links to the names under `latest/` in **Settings > Machines > Add machine**. They stay the same for every version, so publishing a new version needs no Vibe release. Never rename them.

### Set up once

1. In the Cloudflare account that hosts blasto.dev, open the `blasto-downloads` bucket. Under **Settings > Custom Domains**, connect `downloads.blasto.dev`. Leave the `r2.dev` address disabled.
2. Under **R2 > Overview > API Tokens > Manage**, create an account token with **Object Read & Write** for the `blasto-downloads` bucket only. Store its two values in this repository as the secrets `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.

### Publish a version

Do this only after the GitHub Release is approved and published. Open **Actions > Publish download > Run workflow** on `main` and enter the version, such as `1.0.0`. The workflow:

1. Downloads the files of that release. It refuses a draft.
2. Checks the signature of `SHA256SUMS` against `LINUX_GPG_FINGERPRINT` and every file against `SHA256SUMS`.
3. Uploads the version to its own folder. A published version is never replaced with other files. Release a new version instead.
4. Points the names under `latest/` to this version, puts `SHA256SUMS` and its signature next to them, and checks that the public address serves them.

To go back, run the workflow again with the earlier version. To withdraw a version, go back first, then delete its folder and purge it from the Cloudflare cache.

A download is saved under the name of its version, so it matches `SHA256SUMS`. After publishing the first version, list Node as released in `blastoinc/website` ([blasto.dev/download](https://blasto.dev/download/)). That page shows the Linux key fingerprint as a second source.

## Automatic updates

The app looks for a newer version each time it starts, starting with the first version that contains this check. Earlier versions have to be replaced by hand once.

- The app reads `latest-mac.yml`, `latest.yml` (Windows) or `latest-linux.yml` from `https://downloads.blasto.dev/node-desktop/`. **Publish download** writes them last, with each address pointing at the folder of its version. Publishing a version therefore installs it on every computer at its next start.
- At login the app installs the update before it starts any connection, so no job is interrupted. If someone opened the app, the connections start right away and it asks before it restarts. **Later** installs the update when the app quits.
- macOS refuses an update that is not signed with the same Developer ID. On Windows and Linux the app reads `SHA256SUMS` and `SHA256SUMS.asc` from the folder of the version. It accepts a package only when the release key signed the list and the list has that package under the file name of that version. See [the release key](CODE_SIGNING.md#linux).
- An AppImage is replaced under its current file name, so the name can show an older version. The login service and shortcuts keep working.
- Windows for all users and the deb package need an administrator. They do not update at login. The app asks when someone opens its window, and then the system asks for permission.
- If an update cannot be installed, the current version goes on. If the Windows installer itself fails, the app stays closed until its next start and then skips the update once.
- An app never installs an older version. Publishing an earlier version again stops the update for computers that do not have it yet. To repair computers that do, release a fixed version with a higher number.

CI updates an installed Windows app and an AppImage from one version to the next with `scripts/smoke-update.js`, and checks that a wrong signature changes nothing. It does not cover macOS, the deb package or Windows for all users. Before publishing the first version with this check, install its signed packages on those systems, then publish the next version and confirm that the app updates and that its connections return.
