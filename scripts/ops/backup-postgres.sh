#!/usr/bin/env bash
# Operator-scheduled custom dump. The deployment workflow never invokes this job.
set -euo pipefail
umask 077
if [[ ! ${PGSERVICE:-} =~ ^[[:alnum:]_-]+$ || ${BACKUP_DIR:-} != /* || ! -d ${BACKUP_DIR:-} ]]; then
  echo 'Configure a PostgreSQL service and absolute protected backup directory' >&2
  exit 2
fi
partial=$(mktemp "$BACKUP_DIR/.micm-XXXXXXXX")
trap 'rm -f -- "$partial"' EXIT
archive="$BACKUP_DIR/micm-$(date -u +%Y%m%dT%H%M%SZ)-${partial##*-}.dump"
if ! pg_dump --no-password --format=custom --dbname="service=$PGSERVICE" --file="$partial" 2>/dev/null ||
   ! pg_restore --list "$partial" >/dev/null 2>&1; then
  echo 'Backup or archive validation failed' >&2
  exit 1
fi
mv "$partial" "$archive"
printf 'Completed %s\n' "${archive##*/}"
