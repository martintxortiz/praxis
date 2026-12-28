#!/usr/bin/env bash
set -uo pipefail

keep="${BACKUP_KEEP:-7}"
trap 'exit 0' TERM INT

log() { echo "$(date -u +%FT%TZ) $*"; }

back_up() {
    local size available file
    size="$(psql --no-psqlrc -tAc 'SELECT pg_database_size(current_database())')" || return 1
    available="$(df --output=avail -B1 /backups | tail -n 1)"
    if [ "$available" -lt "$size" ]; then
        log "ERROR: Not enough space for a backup: $available bytes free, $size needed" >&2
        return 1
    fi
    file="/backups/praxis-$(date -u +%Y%m%dT%H%M%SZ).dump"
    if ! pg_dump --format=custom --file="$file.partial" || ! mv "$file.partial" "$file"; then
        rm -f "$file.partial"
        return 1
    fi
    log "Wrote $file"
    ls -1 /backups/praxis-*.dump | sort -r | tail -n "+$((keep + 1))" | xargs -r rm --
}

rm -f /backups/*.partial
while true; do
    if [ -z "$(find /backups -name 'praxis-*.dump' -mmin -1435)" ]; then
        back_up || log "ERROR: The backup failed, trying again in 10 minutes" >&2
    fi
    sleep 600 &
    wait $!
done
