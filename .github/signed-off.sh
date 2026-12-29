#!/bin/sh
# Checks that every commit is signed off by its author and by anyone named as a co-author: sh .github/signed-off.sh <base> <head>
set -eu

missing=0
for c in $(git rev-list --no-merges "$1..$2"); do
  author=$(git show -s --format=%ae "$c")
  case "$author" in *"[bot]@users.noreply.github.com") continue ;; esac
  signed=$(git show -s --format='%(trailers:key=Signed-off-by,valueonly)' "$c")
  if ! printf '%s\n' "$signed" | grep -qiF "<$author>"; then
    echo "$(git show -s --format='%h %s' "$c"): no Signed-off-by line from its author" >&2
    missing=1
  fi
  for mail in $(git show -s --format='%(trailers:key=Co-authored-by,valueonly)' "$c" | sed -n 's/.*<\([^> ]*\)>.*/\1/p'); do
    if ! printf '%s\n' "$signed" | grep -qiF "<$mail>"; then
      echo "$(git show -s --format='%h %s' "$c"): a co-author has not signed off" >&2
      missing=1
    fi
  done
done
if [ "$missing" = 1 ]; then
  echo "To add a sign-off: git rebase --signoff $1, then git push --force-with-lease. CONTRIBUTING.md says why." >&2
  exit 1
fi
echo "Every commit is signed off"
