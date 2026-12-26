#!/usr/bin/env bash
# Chooses the version of a release.
# Usage: git ls-remote --refs --tags origin 'v*' | scripts/next-version.sh <version in package.json> <commit> <event>
# Prints two lines for $GITHUB_OUTPUT: the version to publish, and the one before it.
set -euo pipefail

CURRENT="$1" COMMIT="$2" EVENT="$3"
REFS=$(cat)
TAGS=$(awk '{ sub(/.*refs\/tags\/v/, ""); print }' <<< "$REFS" | sort -V)
[ -n "$TAGS" ] || { echo "No tags found" >&2; exit 1; }
TAGGED=$(awk -v ref="refs/tags/v$CURRENT" '$2 == ref { print $1 }' <<< "$REFS")

NEW=$CURRENT
# A version without a tag was set by hand, for a minor or major release. When the
# tag is on this very commit, this is a re-run of its push, which goes on with it.
if [ -n "$TAGGED" ] && { [ "$EVENT" != push ] || [ "$TAGGED" != "$COMMIT" ]; }; then
  NEW="${CURRENT%.*}.$((${CURRENT##*.} + 1))"
fi
echo "version=$NEW"
echo "previous=$(printf '%s\n' "$TAGS" "$NEW" | sort -Vu | awk -v new="$NEW" '$0 == new { print last; exit } { last = $0 }')"
