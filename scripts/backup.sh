#!/usr/bin/env bash
# Schedule on a private host with pg_dump, age and AWS CLI installed.
set -euo pipefail
umask 077
: "${DATABASE_URL:?}" "${BACKUP_AGE_RECIPIENT:?}" "${BACKUP_BUCKET:?}"
key="studio/$(date -u +%Y-%m-%dT%H-%M-%SZ)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
pg_dump --dbname="$DATABASE_URL" --format=custom --no-acl --no-owner > "$tmp/db.dump"
pg_restore --list "$tmp/db.dump" > /dev/null
age -r "$BACKUP_AGE_RECIPIENT" -o "$tmp/db.age" "$tmp/db.dump"
aws s3 cp "$tmp/db.age" "s3://$BACKUP_BUCKET/$key/db.age" --only-show-errors
if [[ -n "${R2_BUCKET:-}" ]]; then
  : "${R2_ACCOUNT_ID:?}"
  aws --profile studio-r2 --endpoint-url "https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com" s3 sync "s3://$R2_BUCKET" "$tmp/assets" --only-show-errors
  tar -C "$tmp/assets" -cf - . | age -r "$BACKUP_AGE_RECIPIENT" | aws s3 cp - "s3://$BACKUP_BUCKET/$key/assets.tar.age" --only-show-errors
fi
printf '%s\n' "$key" | aws s3 cp - "s3://$BACKUP_BUCKET/$key/READY" --only-show-errors
