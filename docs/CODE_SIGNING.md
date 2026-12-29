# Code signing

Release tags and Desktop release builds always sign. If a required secret or variable is missing or malformed, the build stops and names the setting. It never prints the value and never falls back to unsigned packages. Pull request and branch CI stays unsigned and needs no secrets.

| Build | Unsigned | Signed |
| --- | --- | --- |
| GitHub Actions | CI on a pull request or branch | **Desktop release** on `main`, and every `v*` tag |
| npm script | `npm run build` | `npm run build:signed` |

| Platform | What is signed | Check |
| --- | --- | --- |
| macOS | The app for arm64 and x64, with a Developer ID Application certificate, the hardened runtime and a secure timestamp. The DMG is signed with the same certificate. Apple notarizes the app and the DMG with `notarytool`. The ticket is stapled to both the `.app` and the `.dmg`. | `codesign --verify --deep --strict`, `xcrun stapler validate` on the app and the DMG, and `spctl --assess` |
| Linux | A detached armored GPG signature (`.asc`) for the AppImage and the deb, plus `SHA256SUMS` and `SHA256SUMS.asc` | `gpg --verify` against the pinned fingerprint and `blasto-release-key.asc` |
| Windows | The app, the Python of its worker, its elevation helper, the uninstaller and the NSIS installer, through Azure Artifact Signing | `Get-AuthenticodeSignature` with `Status -eq 'Valid'`, a timestamp, and a verified publisher, including the installed files |

The ZIP container is not notarized itself. macOS checks the signed, notarized and stapled app inside.

On Windows use the workflow, not the npm script alone. Azure signs files between two builds, so the script only prepares the first one.

## Where to store the settings

Open **Settings > Secrets and variables > Actions** in `blastoinc/node-desktop`. Store each name below as a **repository** secret or a **repository** variable, matching the Kind column. Do not use GitHub environments. This private repository cannot use environment secrets.

Anyone who can push a workflow to this repository can read repository secrets. Keep write access limited.

| Platform | Secrets | Variables |
| --- | --- | --- |
| macOS | `MACOS_CERTIFICATE_P12`, `MACOS_CERTIFICATE_PASSWORD`, `APPLE_API_KEY_P8` | `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID`, `APPLE_TEAM_ID` |
| Linux | `LINUX_GPG_PRIVATE_KEY`, `LINUX_GPG_PASSPHRASE` | `LINUX_GPG_FINGERPRINT` may also be stored as a secret. The workflow reads the secret first, then the variable. |
| Windows | `AZURE_SIGNER_NAME` is optional | `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_CERTIFICATE_PROFILE` |

## macOS

You need a paid [Apple Developer Program](https://developer.apple.com/programs/) membership. Only the Account Holder can create a Developer ID certificate.

1. On a Mac, open **Keychain Access > Certificate Assistant > Request a Certificate From a Certificate Authority**. Save the request to disk.
2. In [Certificates](https://developer.apple.com/account/resources/certificates/list), add a **Developer ID Application** certificate and upload the request. Other certificate types, including Developer ID Installer, will not work.
3. Download the certificate and open it. In Keychain Access under **My Certificates**, select it together with its private key and export a `.p12` file with a strong password.
4. As an admin, open [App Store Connect > Users and Access > Integrations](https://appstoreconnect.apple.com/access/integrations/api) and create a **Team Key** with the Developer role. Download the `.p8` file. Apple lets you download it only once.
5. Copy the **Key ID** and the **Issuer ID** from that page. Copy the **Team ID** from [Membership details](https://developer.apple.com/account#MembershipDetailsCard).
6. Add the settings, then delete the `.p12` and `.p8` files or move them to secure offline storage.

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `MACOS_CERTIFICATE_P12` | The `.p12` file encoded as base64 |
| Secret | `MACOS_CERTIFICATE_PASSWORD` | The password of the `.p12` file |
| Secret | `APPLE_API_KEY_P8` | The full text of the `.p8` file |
| Variable | `APPLE_API_KEY_ID` | Key ID |
| Variable | `APPLE_API_ISSUER_ID` | Issuer ID |
| Variable | `APPLE_TEAM_ID` | The 10-character Team ID |

```sh
base64 -i certificate.p12 | tr -d '\n' | gh secret set MACOS_CERTIFICATE_P12 --repo blastoinc/node-desktop
gh secret set MACOS_CERTIFICATE_PASSWORD --repo blastoinc/node-desktop
gh secret set APPLE_API_KEY_P8 --repo blastoinc/node-desktop < AuthKey_YOUR_KEY_ID.p8
gh variable set APPLE_API_KEY_ID --repo blastoinc/node-desktop --body YOUR_KEY_ID
gh variable set APPLE_API_ISSUER_ID --repo blastoinc/node-desktop --body YOUR_ISSUER_ID
gh variable set APPLE_TEAM_ID --repo blastoinc/node-desktop --body YOUR_TEAM_ID
```

The signed build uses the hardened runtime and a secure timestamp, signs the DMG, notarizes with `notarytool` and the App Store Connect API key, then staples both the app and the DMG.

Notarization fails until the Account Holder accepts any pending Apple agreements.

## Linux

Create a key used only for these packages. Run this on a trusted computer and choose a strong passphrase when asked.

```sh
gpg --quick-gen-key "Blasto Inc Linux packages <support@blasto.dev>" rsa4096 sign 2y
gpg --list-keys --with-colons "Blasto Inc Linux packages" | awk -F: '/^fpr/ {print $10; exit}'
```

The second command prints the fingerprint. Use it in place of `FINGERPRINT`.

```sh
gpg --armor --export-secret-keys FINGERPRINT | gh secret set LINUX_GPG_PRIVATE_KEY --repo blastoinc/node-desktop
gh secret set LINUX_GPG_PASSPHRASE --repo blastoinc/node-desktop
gh secret set LINUX_GPG_FINGERPRINT --repo blastoinc/node-desktop --body FINGERPRINT
```

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `LINUX_GPG_PRIVATE_KEY` | The armored private key |
| Secret | `LINUX_GPG_PASSPHRASE` | Its passphrase |
| Secret | `LINUX_GPG_FINGERPRINT` | The full fingerprint of the primary key, without spaces |

Back up the private key and its revocation certificate offline. Extend the key before it expires and update `LINUX_GPG_PRIVATE_KEY` with the new export.

The build exports the public key as `blasto-release-key.asc`. The app carries the same key in `src/main/release-signature.js` and checks `SHA256SUMS.asc` with it before it [updates itself](DESKTOP_RELEASE.md#automatic-updates) on Windows or Linux. Installed apps accept only the key they were built with, and the checksums step of a release fails when the keys differ. Extending the expiry date keeps the key. To move to a new RSA key, first release a version that also accepts the new key and give it time to reach every computer. Installed apps that miss it need a new version by hand.

Linux does not check these signatures during a manual installation. Customers verify a download themselves:

```sh
gpg --import blasto-release-key.asc
gpg --fingerprint
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
gpg --verify Blasto-Node-1.0.0-amd64.deb.asc Blasto-Node-1.0.0-amd64.deb
```

The reported fingerprint must match `LINUX_GPG_FINGERPRINT` and the fingerprint published on blasto.dev.

## Windows

This uses the same Azure Artifact Signing account and certificate profile as `blastoinc/blasto`. No certificate file or client secret is stored in GitHub. If the account or profile does not exist yet, follow the [Blasto Windows signing guide](https://github.com/blastoinc/blasto/blob/main/packaging/windows/SIGNING.md) first.

**Signed files show the publisher name and location from the certificate.** Review the certificate subject before the first signed build.

1. In **Microsoft Entra ID > App registrations**, create a single-tenant app such as `Blasto Node Windows signing`. Leave the redirect URI empty. A separate app lets you revoke this repository without affecting Blasto.
2. In the app, open **Certificates & secrets > Federated credentials > Add credential > Other issuer** and enter these exact values. The subject includes GitHub's numeric IDs and allows the `main` branch used by Desktop release.

| Field | Value |
| --- | --- |
| Issuer | `https://token.actions.githubusercontent.com` |
| Subject | `repo:blastoinc@372207722/node-desktop@1507450220:ref:refs/heads/main` |
| Audience | `api://AzureADTokenExchange` |

3. For a `v*` tag release, add a second federated credential whose subject is `repo:blastoinc@372207722/node-desktop@1507450220:ref:refs/tags/vX.Y.Z` for that tag. Azure login on a tag uses the tag ref, not `main`.
4. In the Artifact Signing account, open the certificate profile. Under **Access control (IAM)**, assign the app the **Artifact Signing Certificate Profile Signer** role on that profile only.
5. Add the settings. Each repository needs its own copy. `AZURE_CLIENT_ID` differs if you created a separate app.

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `AZURE_CLIENT_ID` | App Overview, Application (client) ID |
| Variable | `AZURE_TENANT_ID` | App Overview, Directory (tenant) ID |
| Variable | `AZURE_SUBSCRIPTION_ID` | Signing account Overview, Subscription ID |
| Variable | `AZURE_SIGNING_ENDPOINT` | Signing account Overview, Account URI, such as `https://eus.codesigning.azure.net` |
| Variable | `AZURE_SIGNING_ACCOUNT` | Signing account name |
| Variable | `AZURE_CERTIFICATE_PROFILE` | Name of the active Public Trust profile |
| Secret | `AZURE_SIGNER_NAME` | Optional. Common name in the certificate subject, case-sensitive, without `CN=` |

The workflow signs in with GitHub OIDC through `azure/login`, then signs with `azure/artifact-signing-action`. Files use a SHA256 digest and an RFC3161 timestamp from `http://timestamp.acs.microsoft.com` with a SHA256 timestamp digest. The app, helper and uninstaller are signed before the installer.

If `AZURE_SIGNER_NAME` is set, verification requires that exact publisher. If it is unset, verification requires a non-empty publisher on the signed binary.

If login reports `AADSTS70025` or `AADSTS700213`, compare the federated credential with the values above. If it reports no subscriptions, check the signer role and allow a few minutes for it to take effect. The Blasto guide covers both in detail.

## Test the setup

Run **Desktop release** on `main` with **draft_release** cleared. This signs and verifies all three platforms and publishes nothing. Download the workflow artifacts that end in `-signed`.

A `v*` tag that matches the package version also signs and verifies every platform. Missing credentials fail the run.

Pull requests also rehearse the Windows build with a throwaway certificate. The rehearsal does not contact Azure and its output is discarded.
