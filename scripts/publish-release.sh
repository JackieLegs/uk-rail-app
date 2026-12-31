#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <version> [release notes]" >&2
  exit 2
fi

VERSION="$1"
shift
RELEASE_NOTES="${*:-Release $VERSION}"
PEBBLE="${PEBBLE:-pebble}"

npm version "$VERSION" --no-git-tag-version
"$PEBBLE" build

PBW="build/UKRailPin.pbw"
"$PEBBLE" publish \
  --pbw "$PBW" \
  --version "$VERSION" \
  --release-notes "$RELEASE_NOTES" \
  --is-published \
  --non-interactive \
  --no-gif-all-platforms

echo "Published UK Rail $VERSION."
echo "Commit the version bump and push a matching v$VERSION tag when you are ready."