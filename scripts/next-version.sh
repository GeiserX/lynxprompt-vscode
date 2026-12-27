#!/usr/bin/env bash
# Chooses the version of a release.
# Usage: git ls-remote --tags origin 'v*' | scripts/next-version.sh <version in package.json> <commit>
# Prints two lines for $GITHUB_OUTPUT: the version to publish, and the one before it.
set -euo pipefail

CURRENT="$1" COMMIT="$2"
REFS=$(cat)
TAGS=$(awk '{ sub(/.*refs\/tags\/v/, ""); sub(/\^\{\}$/, ""); print }' <<< "$REFS" | sort -Vu)
[ -n "$TAGS" ] || { echo "No tags found" >&2; exit 1; }
# An annotated tag has two lines, and the one with ^{} names its commit
TAGGED=$(awk -v ref="refs/tags/v$CURRENT" '$2 == ref && !found { found = $1 } $2 == ref "^{}" { found = $1 } END { print found }' <<< "$REFS")

NEW=$CURRENT
# No store has a version without a tag. A tag on this very commit is its own
# release, which goes on. So a re-run always finds the version of its first run.
if [ -n "$TAGGED" ] && [ "$TAGGED" != "$COMMIT" ]; then
  NEW="${CURRENT%.*}.$((${CURRENT##*.} + 1))"
fi
echo "version=$NEW"
echo "previous=$(printf '%s\n' "$TAGS" "$NEW" | sort -Vu | awk -v new="$NEW" '$0 == new { print last; exit } { last = $0 }')"
