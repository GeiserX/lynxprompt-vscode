#!/usr/bin/env bash
# Publish a packaged .vsix to the Open VSX Registry (the store Cursor, VSCodium
# and Windsurf install from).
# Usage: OVSX_PAT=... scripts/publish-openvsx.sh <file.vsix>
set -euo pipefail

VSIX="${1:?usage: publish-openvsx.sh <file.vsix>}"

if [ -z "${OVSX_PAT:-}" ]; then
  echo "::error::OVSX_PAT is empty. Create an access token at https://open-vsx.org/user-settings/tokens and save it as the repository secret OVSX_PAT."
  exit 1
fi
if [ ! -f "$VSIX" ]; then
  echo "::error::VSIX not found: $VSIX"
  exit 1
fi

# --skip-duplicate: a re-run of a version already on Open VSX succeeds quietly.
npx -y ovsx@1.3.0 publish "$VSIX" -p "$OVSX_PAT" --skip-duplicate
