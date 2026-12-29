#!/bin/bash
# Runs beside the database. It makes a backup each night, and whenever the app asks for one, and deletes
# the oldest nightly ones. The app itself can't do this: it may read and add, and never sees this login.
set -uo pipefail
umask 077 # a backup holds customers' names
cd /backups || exit 1
export PGCONNECT_TIMEOUT=5
trap 'exit 0' TERM INT

sql() { psql -qtAX -v ON_ERROR_STOP=1 "$@"; }

# The oldest that waits. If none does and the night's is missing, that one is added: also when the
# computer was off at two in the morning, and again an hour after one that failed.
next() {
  sql -v free="$(df --output=avail -B1 . | tail -1 | tr -d ' ')" 2>/dev/null <<'SQL'
INSERT INTO backup_keeper (seen_at, free_bytes) VALUES (now(), :free)
  ON CONFLICT (single) DO UPDATE SET seen_at = now(), free_bytes = excluded.free_bytes;
WITH due AS (
  SELECT (date_trunc('day', (now() AT TIME ZONE 'Africa/Lagos') - interval '2 hours') + interval '2 hours')
    AT TIME ZONE 'Africa/Lagos' AS at
), asked AS (
  SELECT id, asked_by FROM backup WHERE finished_at IS NULL AND asked_at > now() - interval '1 day'
  ORDER BY asked_at LIMIT 1
), night AS (
  INSERT INTO backup (asked_by) SELECT 'program:night' FROM due
  WHERE NOT EXISTS (SELECT 1 FROM asked)
    AND coalesce((SELECT every_night FROM backup_plan ORDER BY id DESC LIMIT 1), true)
    AND (SELECT min(applied_at) FROM migration) < due.at
    AND NOT EXISTS (SELECT 1 FROM backup WHERE asked_by = 'program:night'
      AND (finished_at >= due.at AND file IS NOT NULL OR asked_at > now() - interval '1 hour'))
  RETURNING id, asked_by
)
SELECT id || ' ' || asked_by FROM asked UNION ALL SELECT id || ' ' || asked_by FROM night;
SQL
}
failed() { sql -v id="$1" -v why="$2" <<<"UPDATE backup SET finished_at = now(), problem = :'why' WHERE id = :'id'"; }

make() {
  local id=$1 kind= file why=
  [ "$2" = program:night ] && kind=-night
  file=$(date -u +%Y-%m-%d_%H%M%S)$kind.dump
  rm -f -- *.part
  if ! pg_dump --format=custom >"$file.part"; then why=not_saved
  elif ! pg_restore --file=/dev/null "$file.part"; then why=not_whole # it reads every byte
  elif ! mv "$file.part" "$file"; then why=not_saved
  fi
  if [ -n "$why" ]; then
    rm -f "$file.part"
    failed "$id" "$why"
    return
  fi
  sql -v id="$id" -v file="$file" -v bytes="$(stat -c %s "$file")" \
    <<<"UPDATE backup SET finished_at = now(), file = :'file', bytes = :bytes WHERE id = :'id'"
  [ -n "$kind" ] || return 0
  # Only nightly ones, only after a new one is safe, and only by the name that this program gives them.
  local keep
  keep=$(sql <<<"SELECT coalesce((SELECT keep FROM backup_plan ORDER BY id DESC LIMIT 1), 14)") || return
  [[ $keep =~ ^[0-9]+$ ]] || return
  printf '%s\n' ????-??-??_??????-night.dump | sort -r | tail -n "+$((keep + 1))" | xargs -r rm -f --
}

while :; do
  # The database may be starting, or being restored. Then this waits, as the app does.
  if found=$(next) && [ -n "$found" ]; then
    read -r id asked_by <<<"$found"
    make "$id" "$asked_by"
  fi
  sleep "${EVERY:-20}" &
  wait $!
done
