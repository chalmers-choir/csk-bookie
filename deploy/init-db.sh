#!/bin/sh
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv migrator_password CSK_MIGRATOR_PASSWORD
\getenv api_password CSK_API_PASSWORD

CREATE ROLE csk_migrator LOGIN PASSWORD :'migrator_password';
CREATE ROLE csk_api LOGIN PASSWORD :'api_password';
REVOKE ALL ON DATABASE csk_bookie FROM PUBLIC;
GRANT CONNECT ON DATABASE csk_bookie TO csk_migrator, csk_api;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO csk_migrator;
GRANT CREATE ON DATABASE csk_bookie TO csk_migrator;
GRANT USAGE ON SCHEMA public TO csk_api;

ALTER DEFAULT PRIVILEGES FOR ROLE csk_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO csk_api;
SQL
