# Desktop releases

1. Set the package version and review frozen guides, locale parity and protocol changes. Generate icons with `node scripts/generate-icons.js` and check sources with `node scripts/check-syntax.js`. Include the generated assets in the release commit.
2. Check the verify and package jobs on GitHub Actions. Download the Blasto-Node artifacts for macOS (arm64 and x64 DMG and ZIP), Windows (x64 NSIS) and Linux (x64 AppImage and deb).
3. For publishing, configure RELEASE_TOKEN with repository release access. Set MAC_CERTIFICATE, MAC_PASSWORD, APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID, WIN_CERTIFICATE and WIN_PASSWORD as GitHub secrets. Keep certificates and passwords out of source control.
4. Push a matching version tag such as `v1.0.0`. The release matrix publishes to a draft with credentials. Manual runs and runs without a release token build artifacts only.
5. On each target OS check signing where applicable, fresh registration, browser callback on a compatible deployment, both modes, offline help, English and Spanish menus, login startup after signing out, service removal and revocation. Keep the AppImage in a stable location. Confirm both macOS architectures and all assets before publishing the draft.

For rollback, keep the previous release available, withdraw affected installers and reinstall the previous package. Disable the login service before changing the executable path.
