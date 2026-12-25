#!/usr/bin/env bash
# Verify Developer ID signatures, stapled tickets and Gatekeeper on the app and DMG.
set -euo pipefail

if [[ ! "${APPLE_TEAM_ID:-}" =~ ^[A-Z0-9]{10}$ ]]; then
  echo '::error::Missing: APPLE_TEAM_ID.'
  exit 1
fi

shopt -s nullglob
apps=(dist/mac/*.app dist/mac-arm64/*.app)
dmgs=(dist/*.dmg)
if [[ ${#apps[@]} -ne 2 ]]; then
  echo "::error::Expected arm64 and x64 apps, found ${#apps[@]}"
  exit 1
fi
if [[ ${#dmgs[@]} -ne 2 ]]; then
  echo "::error::Expected arm64 and x64 disk images, found ${#dmgs[@]}"
  exit 1
fi

for app in "${apps[@]}"; do
  codesign --verify --deep --strict --verbose=2 "$app"
  details=$(codesign --display --verbose=2 "$app" 2>&1)
  grep -q '^Authority=Developer ID Application: ' <<< "$details"
  grep -Eq 'flags=.*runtime' <<< "$details"
  grep -q '^Timestamp=' <<< "$details"
  grep -qx "TeamIdentifier=${APPLE_TEAM_ID}" <<< "$details"
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=2 "$app"
done

for dmg in "${dmgs[@]}"; do
  codesign --verify --strict --verbose=2 "$dmg"
  details=$(codesign --display --verbose=2 "$dmg" 2>&1)
  grep -q '^Authority=Developer ID Application: ' <<< "$details"
  grep -q '^Timestamp=' <<< "$details"
  grep -qx "TeamIdentifier=${APPLE_TEAM_ID}" <<< "$details"
  xcrun stapler validate "$dmg"
  spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
done
