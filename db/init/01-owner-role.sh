#!/bin/sh
# Runs once, when the postgres image initialises an empty data volume
# (mounted at /docker-entrypoint-initdb.d by compose.dokploy.yml and compose.database.yml).
#
# The image's POSTGRES_USER (postgres) is the cluster superuser and is used only here.
# Migrations and owner scripts connect as game_shelf_owner, which is NOT a superuser:
# it owns the game_shelf database, schemas and SECURITY DEFINER functions and can
# create the game_shelf_app/game_shelf_runtime roles (CREATEROLE), nothing more.
set -eu
: "${DATABASE_OWNER_PASSWORD:?Set DATABASE_OWNER_PASSWORD}"

extra=""
if [ "${GAME_SHELF_LOCAL_TESTS:-}" = "true" ]; then
  # Local only: database tests create and force-drop throwaway databases.
  extra="CREATEDB"
fi

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_password="$DATABASE_OWNER_PASSWORD" -v extra="$extra" <<'SQL'
SELECT format('CREATE ROLE game_shelf_owner LOGIN NOSUPERUSER CREATEROLE NOREPLICATION NOBYPASSRLS %s PASSWORD %L',
  :'extra', :'owner_password') \gexec
ALTER DATABASE game_shelf OWNER TO game_shelf_owner;
SQL

if [ "${GAME_SHELF_LOCAL_TESTS:-}" = "true" ]; then
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -c 'GRANT pg_signal_backend TO game_shelf_owner'
fi
