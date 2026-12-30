# Desktop releases

1. Set the package version and review frozen guides, locale parity and protocol changes. Generate icons with `node scripts/generate-icons.js` and check sources with `node scripts/check-syntax.js`. Include the generated assets in the release commit and merge it to `main`.
2. Check the verify and package jobs on GitHub Actions. CI packages are always unsigned. CI also opens each packaged app and keeps pictures of its window as `Window-*` artifacts. Both workflows bundle the app into `dist-app/` and stop before uploading if a package contains source, source maps, tests or specs.
3. Configure [code signing](CODE_SIGNING.md) once for each platform. Keep certificates, keys and passwords out of source control.
4. Open **Actions > Desktop release > Run workflow** on `main`.

| Option | Default | Result |
| --- | --- | --- |
| **draft_release** | Off | Saves the signed packages, their copies for the [download links](#public-downloads), the update files, `SHA256SUMS`, `SHA256SUMS.asc` and `blasto-release-key.asc` in a draft GitHub Release named after the package version. |

The workflow always signs and verifies every package. It fails if any signing secret or variable is missing. With **draft_release** off, it keeps the signed packages as workflow artifacts. Pushing a `v*` tag that matches the package version also starts a signed build and fails closed if a credential is missing.

5. Download the packages for macOS (arm64 and x64 DMG and ZIP), Windows (x64 NSIS) and Linux (x64 AppImage and deb). On each target OS check the signature, fresh registration, browser callback on a compatible deployment, each mode, offline help, English and Spanish menus, login startup after signing out, service removal and revocation. Keep the AppImage in a stable location. Confirm both macOS architectures and all assets.
6. Run [Publish download](#publish-a-version). Do not publish the draft by hand, because the workflow checks it first.

For rollback, keep the previous release available, withdraw affected installers and reinstall the previous package. Disable the login service before changing the executable path.

## The worker

The macOS, Windows and Linux apps carry the `blasto-node` worker from Blasto Core and a Python of its own, so people install nothing else from Blasto to run jobs. Jobs still use Git and the coding tools on the computer.

- `vendor/worker` holds the compiled worker, its Core commit and its SHA-256. Builds use this copy and need no access to the Core repository.
- `scripts/bundle-worker.js` downloads Python and three packages from pinned addresses, checks each SHA-256, adds the worker and leaves only compiled files in `build/worker`.
- CI and signed builds run one job with the worker inside the packaged app.

To ship a newer worker, check out the Core commit you want and run the command below with Python 3.13. Commit both files with a new app version. Choose a commit whose worker no longer sends `machine_hash` when it registers. The copy from commit `c87dc507` still does, so replace it before the next release. The worker updates only with the app, which [updates itself](#automatic-updates).

```sh
python3.13 scripts/vendor-worker.py ../core
```

Intel Macs use cryptography 48.0.1, the last release built for them. Its known problems are in X.509 path checks and PKCS#7 decryption. The worker uses neither, and a test fails if that changes.

## Public downloads

The published GitHub Release is the download. Nothing is copied to another host.

| Part | Address |
| --- | --- |
| Current version | `https://github.com/blastoinc/node-desktop/releases/latest/download/` followed by `Blasto-Node-mac-arm64.dmg`, `Blasto-Node-mac-x64.dmg`, `Blasto-Node-windows-x64.exe`, `Blasto-Node-linux-x64.AppImage` or `Blasto-Node-linux-x64.deb` |
| Every version | `https://github.com/blastoinc/node-desktop/releases/download/v1.0.0/Blasto-Node-1.0.0-arm64.dmg` and so on |

Every release also holds its packages under the names without a version. **Desktop release** adds these copies before it signs `SHA256SUMS`, so the signature covers them. [blasto.dev/download](https://blasto.dev/download/) and Blasto Vibe (**Settings > Machines > Add machine**) link to them, so a new version needs no change there. Never rename them.

These links work only while this repository is public. Never put a GitHub token in a public link or in the app.

### Publish a version

Approve the draft first. Then open **Actions > Publish download > Run workflow** on `main` and enter the version, such as `1.0.0`. The workflow:

1. Stops with a message while the repository is private. Nothing changes.
2. Checks the signature of `SHA256SUMS` against `LINUX_GPG_FINGERPRINT`, every file against `SHA256SUMS`, the copies for the download links and the update files.
3. Publishes the draft and marks it as the latest release. This creates the version tag on the commit that was built.
4. Downloads from the public links without signing in and compares the result with the release.

A draft that was signed without the copies is refused, because adding a file would need a new signature. Release a new version instead. Never change the files of a signed release.

To go back, run the workflow again with the earlier version. It becomes the latest release again. To withdraw a version, go back first, then delete its release.

After publishing the first version, list Node as released in `blastoinc/website`. That page shows the Linux key fingerprint as a second source.

## Automatic updates

The app looks for a newer version each time it starts. People can also choose **Check for updates** in the Blasto Node menu or the tray menu, which tells them the result.

- The app asks the GitHub Releases of this repository which one is the latest and reads `latest-mac.yml`, `latest.yml` (Windows) or `latest-linux.yml` in it. Publishing a version therefore installs it on every computer at its next start.
- It contacts github.com and GitHub's download servers only. There are no staged rollouts. `electron-updater` would send a random ID of the installation with each request, so the app replaces it with the same fixed value for everyone. The library still writes its random ID to a file on the computer, but never sends it. The requests carry no cookies.
- At login the app installs the update before it starts any connection, so no job is interrupted. If someone opened the app or asked for the update, it asks first. **Later** installs the update when the app quits.
- macOS refuses an update that is not signed with the same Developer ID. On Windows and Linux the app reads `SHA256SUMS` and `SHA256SUMS.asc` of that release. It accepts a package only when the release key signed the list and the list has that package under the file name of that version. See [the release key](CODE_SIGNING.md#linux).
- An AppImage is replaced under its current file name, so the name can show an older version. The login service and shortcuts keep working.
- Windows for all users and the deb package need an administrator. They do not update at login. The app asks when someone opens its window, and then the system asks for permission.
- If an update cannot be installed, the current version goes on. If the Windows installer itself fails, the app stays closed until its next start and then skips the update once.
- An app never installs an older version. Publishing an earlier version again stops the update for computers that do not have it yet. To repair computers that do, release a fixed version with a higher number.
- Installed apps keep the address of this repository. Never rename or move it.

CI updates an installed Windows app and an AppImage from one version to the next with `scripts/smoke-update.js`. It checks that a wrong signature changes nothing and that no request carries an ID of its own. It does not cover macOS, the deb package or Windows for all users. Before publishing the first version with this check, install its signed packages on those systems, then publish the next version and confirm that the app updates and that its connections return.

## Versions 1.0.x

Installed 1.0.x apps look for updates at `https://downloads.blasto.dev/node-desktop/` and cannot learn a new address by themselves. Lead them to GitHub once, after the repository is public and the first version from this workflow is published. Use that version below.

```sh
gh release download v1.2.0 --repo blastoinc/node-desktop --dir release
LINUX_GPG_FINGERPRINT=FINGERPRINT node scripts/bridge-old-updates.js release 1.2.0 bridge
```

The script checks the release like **Publish download** does and writes five files to `bridge`. Upload them by hand to the `node-desktop/` folder of the old `blasto-downloads` bucket, the two checksum files first:

| File | Purpose |
| --- | --- |
| `v1.2.0/SHA256SUMS` and `v1.2.0/SHA256SUMS.asc` | Installed Windows and Linux apps check the package with them. |
| `latest-mac.yml`, `latest.yml` and `latest-linux.yml` | They name the new version, with the full GitHub address of each package. |

Set `Cache-Control: no-cache` on the three `.yml` files. Open one of the addresses in them to check that GitHub serves the package. A 1.0.x app then installs that version at its next start, and every later update comes from GitHub.

Do this once. Keep these files, the bucket's custom domain and that GitHub Release for as long as someone may still run 1.0.x. The other files in the bucket are no longer needed.
