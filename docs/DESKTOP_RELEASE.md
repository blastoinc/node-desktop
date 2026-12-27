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

## Public downloads

This repository is private, so customers cannot download from its GitHub Releases. Keep those releases as the internal record of what was built, signed and approved. Never put a GitHub token in a public link or in the app.

There is no public download location for Blasto Node yet. `downloads.blasto.dev` does not resolve and [blasto.dev/node](https://blasto.dev/node/) offers early access without installer links. The recommended path is a public Cloudflare R2 bucket linked from that page:

| Part | Value |
| --- | --- |
| Bucket | `blasto-downloads`, used only for public files |
| Address | `https://downloads.blasto.dev`, connected as the bucket's custom domain |
| Files | `/node-desktop/v1.0.0/Blasto-Node-1.0.0-arm64.dmg` and so on |
| Links | `https://blasto.dev/node/` and `https://blasto.dev/es/node/` |

### Set up once

1. In the Cloudflare account that hosts blasto.dev, create the bucket. Under **Settings > Custom Domains**, connect `downloads.blasto.dev`. Leave the `r2.dev` address disabled.
2. Add download links for each platform to both language versions of the page in `blastoinc/website`. Show the Linux key fingerprint on the page itself, so customers can check the key against a second source.

### Publish a version

Do this only after the GitHub Release is approved. Upload the exact files from that release. Never rebuild or upload unsigned packages.

```sh
version=1.0.0
mkdir release && cd release
gh release download "v$version" --repo blastoinc/node-desktop
gpg --import blasto-release-key.asc
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum -c SHA256SUMS
for file in *.dmg *.zip *.exe *.AppImage *.deb *.asc SHA256SUMS blasto-release-key.asc; do
  npx wrangler r2 object put "blasto-downloads/node-desktop/v$version/$file" --file "$file" --remote
done
```

Download each public file again, compare it with `SHA256SUMS` and check its signature. Then update the links on blasto.dev. Never replace a file in a published version. Release a new version instead. To withdraw a version, first point the links to the previous one, then delete the affected files and purge them from the Cloudflare cache.

The app does not check for updates. The `latest*.yml` and `.blockmap` files stay in the internal release and are not uploaded.
