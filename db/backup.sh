#!/usr/bin/env bash
set -uo pipefail

keep="${BACKUP_KEEP:-7}"
trap 'exit 0' TERM INT

log() { echo "$(date -u +%FT%TZ) $*"; }

back_up() {
    local size available file oldest
    size="$(psql --no-psqlrc -tAc 'SELECT pg_database_size(current_database())')" || return 1
    [ -n "$size" ] || return 1
    available="$(df --output=avail -B1 /backups | tail -n 1 | tr -d '[:space:]')" || return 1
    [ -n "$available" ] || return 1
    while [ "$available" -lt "$size" ]; do
        oldest="$(ls -1 /backups/praxis-*.dump 2>/dev/null | sort | head -n 1)"
        if [ -z "$oldest" ] || [ "$(ls -1 /backups/praxis-*.dump 2>/dev/null | wc -l)" -le 1 ]; then
            log "ERROR: Not enough space for a backup: $available bytes free, $size needed" >&2
            return 1
        fi
        log "Removing old backup $oldest to free space"
        rm -f -- "$oldest"
        available="$(df --output=avail -B1 /backups | tail -n 1 | tr -d '[:space:]')" || return 1
        [ -n "$available" ] || return 1
    done
    file="/backups/praxis-$(date -u +%Y%m%dT%H%M%SZ).dump"
    if ! pg_dump --format=custom --lock-wait-timeout=30000 --file="$file.partial" || ! mv "$file.partial" "$file"; then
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
