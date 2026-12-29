#!/bin/sh
# PostgreSQL runs this once, when its storage is empty. The migration step makes the limited login.
set -eu
psql -v ON_ERROR_STOP=1 -v password="$POSTGRES_PASSWORD" -U postgres <<'SQL'
CREATE ROLE rp_owner LOGIN PASSWORD :'password' CREATEROLE;
CREATE DATABASE really_paid OWNER rp_owner;
SQL
