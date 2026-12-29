#!/bin/sh
# Checks that every commit is signed off by its author and names no AI tool as a co-author: sh .github/signed-off.sh <base> <head>
set -eu

missing=0
for c in $(git rev-list --no-merges "$1..$2"); do
  author=$(git show -s --format=%ae "$c")
  case "$author" in *"[bot]@users.noreply.github.com") continue ;; esac
  if ! git show -s --format='%(trailers:key=Signed-off-by,valueonly)' "$c" | grep -qiF "<$author>"; then
    echo "$(git show -s --format='%h %s' "$c"): no Signed-off-by line from its author" >&2
    missing=1
  fi
  if git show -s --format='%(trailers:key=Co-authored-by,valueonly)' "$c" | grep -qiE 'noreply@anthropic\.com|copilot|cursoragent|noreply@openai\.com'; then
    echo "$(git show -s --format='%h %s' "$c"): names an AI tool as a co-author" >&2
    missing=1
  fi
done
if [ "$missing" = 1 ]; then
  echo "To add a sign-off: git rebase --signoff $1, then git push --force-with-lease. CONTRIBUTING.md says why." >&2
  exit 1
fi
echo "Every commit is signed off"
