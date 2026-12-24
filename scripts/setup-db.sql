-- Creates the two database accounts and the application database.
-- Run once, as the PostgreSQL superuser, from the project folder:
--   psql -U postgres -f scripts/setup-db.sql
-- It asks for a new password for each account and does not display it.
-- It can be run again safely; it then only sets the passwords anew.
\set ON_ERROR_STOP on

-- modelcard_owner owns the tables and runs migrations. It needs CREATEDB only
-- for the test databases; in production, remove it with
--   ALTER ROLE modelcard_owner NOCREATEDB;
SELECT 'CREATE ROLE modelcard_owner LOGIN CREATEDB'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'modelcard_owner') \gexec

-- modelcard_app runs the application. Migrations give it only the rights it needs.
SELECT 'CREATE ROLE modelcard_app LOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'modelcard_app') \gexec

\echo
\echo 'Choose a password for modelcard_owner (used for migrations):'
\password modelcard_owner
\echo
\echo 'Choose a different password for modelcard_app (used by the application):'
\password modelcard_app

SELECT 'CREATE DATABASE modelcard OWNER modelcard_owner TEMPLATE template0 '
    || 'ENCODING ''UTF8'' LOCALE_PROVIDER icu ICU_LOCALE ''und'''
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'modelcard') \gexec

REVOKE ALL ON DATABASE modelcard FROM PUBLIC;
GRANT CONNECT ON DATABASE modelcard TO modelcard_app;

\echo
\echo 'Done. Now enter both passwords in .env.'
