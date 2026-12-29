-- Local and test logins. The passwords are not secrets.
-- rp_owner runs migrations and creates the limited login, rp_app, just as it would anywhere else.
-- It is not a superuser, so a permission we forgot shows up here first.
CREATE ROLE rp_owner LOGIN PASSWORD 'local-only' CREATEDB CREATEROLE;
GRANT pg_signal_backend TO rp_owner;  -- lets tests drop a database another login just left
CREATE DATABASE really_paid OWNER rp_owner;
