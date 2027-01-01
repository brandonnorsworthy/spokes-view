#!/usr/bin/env bash
# Prints one version's part of CHANGELOG.md. Fails when there is none.
#   .github/release-notes.sh 1.2.3
set -euo pipefail
version="${1:?usage: release-notes.sh X.Y.Z}"
cd "$(dirname "$0")/.."
notes=$(awk -v v="$version" '/^## /{on = ($2 == v); next} on' CHANGELOG.md)
if ! printf '%s' "$notes" | grep -q '[^[:space:]]'; then
  echo "CHANGELOG.md has no entry for $version." >&2
  exit 1
fi
printf '%s\n' "$notes" | sed '/./,$!d'
