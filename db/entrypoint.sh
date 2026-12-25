#!/usr/bin/env bash
set -Eeo pipefail

# If PGDATA already contains an initialized cluster, ensure POSTGRES_USER,
# POSTGRES_PASSWORD, POSTGRES_DB, and the timescaledb extension match the
# current environment before starting PostgreSQL normally.
if [ "${1:-}" = "postgres" ] && [ -s "${PGDATA}/PG_VERSION" ]; then
    if [ "$(id -u)" = "0" ]; then
        exec gosu postgres "$0" "$@"
    fi

    # shellcheck source=/dev/null
    source /docker-entrypoint.sh
    docker_setup_env
    permission_wait_loop

    if [ -n "${POSTGRES_PASSWORD:-}" ]; then
        echo "Syncing PostgreSQL role/database credentials with current environment..."
        pg_ctl -D "$PGDATA" -o "-c listen_addresses='' -p ${PGPORT:-5432}" -w start
        trap 'pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true' EXIT

        admin_user=""
        for candidate in "$POSTGRES_USER" praxis postgres; do
            if [ -n "$candidate" ] && PGHOST='' PGHOSTADDR='' psql --no-password --no-psqlrc -U "$candidate" -d postgres -c "SELECT 1" >/dev/null 2>&1; then
                admin_user="$candidate"
                break
            fi
        done

        if [ -z "$admin_user" ]; then
            echo "ERROR: Could not find a local PostgreSQL superuser role to sync credentials." >&2
            exit 1
        fi

        role_exists="$(PGHOST='' PGHOSTADDR='' psql -v ON_ERROR_STOP=1 --no-password --no-psqlrc -U "$admin_user" -d postgres --tuples-only --no-align --set=user="$POSTGRES_USER" <<-'EOSQL'
SELECT 1 FROM pg_roles WHERE rolname = :'user';
EOSQL
        )"
        if [ "$role_exists" = "1" ]; then
            PGHOST='' PGHOSTADDR='' psql -v ON_ERROR_STOP=1 --no-password --no-psqlrc -U "$admin_user" -d postgres \
                --set=user="$POSTGRES_USER" --set=pass="$POSTGRES_PASSWORD" <<-'EOSQL'
ALTER ROLE :"user" WITH LOGIN SUPERUSER PASSWORD :'pass';
EOSQL
        else
            PGHOST='' PGHOSTADDR='' psql -v ON_ERROR_STOP=1 --no-password --no-psqlrc -U "$admin_user" -d postgres \
                --set=user="$POSTGRES_USER" --set=pass="$POSTGRES_PASSWORD" <<-'EOSQL'
CREATE ROLE :"user" WITH LOGIN SUPERUSER PASSWORD :'pass';
EOSQL
        fi

        db_exists="$(PGHOST='' PGHOSTADDR='' psql -v ON_ERROR_STOP=1 --no-password --no-psqlrc -U "$admin_user" -d postgres --tuples-only --no-align --set=db="$POSTGRES_DB" <<-'EOSQL'
SELECT 1 FROM pg_database WHERE datname = :'db';
EOSQL
        )"
        if [ "$db_exists" != "1" ]; then
            PGHOST='' PGHOSTADDR='' psql -v ON_ERROR_STOP=1 --no-password --no-psqlrc -U "$admin_user" -d postgres \
                --set=db="$POSTGRES_DB" --set=user="$POSTGRES_USER" <<-'EOSQL'
CREATE DATABASE :"db" OWNER :"user";
EOSQL
        fi

        PGHOST='' PGHOSTADDR='' psql -v ON_ERROR_STOP=1 --no-password --no-psqlrc -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<-'EOSQL'
CREATE EXTENSION IF NOT EXISTS timescaledb;
EOSQL

        pg_ctl -D "$PGDATA" -m fast -w stop
        trap - EXIT
        echo "PostgreSQL credentials synced."
    fi
fi

exec /docker-entrypoint.sh "$@"
