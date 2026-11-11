# CHOKUDA — PostgreSQL migration runbook

## Current migration state

The production application still uses SQLite until the application data-access layer has been fully converted and the data migration has been rehearsed. The migration branch adds a PostgreSQL 17 service only; it does not switch application traffic to PostgreSQL.

- PostgreSQL service: `postgres`
- Database: `chokuda` (configurable with `POSTGRES_DB`)
- User: `chokuda` (configurable with `POSTGRES_USER`)
- Persistent Docker volume: `chokuda_postgres_data`
- Network: internal Docker Compose network only; no host port is published.
- Health check: `pg_isready`; the application waits for it to become healthy.

Before starting the PostgreSQL service, set a long random `POSTGRES_PASSWORD` in `.env`. Do not commit the production `.env` or put the password in GitHub source files.

Start only the database during the migration rehearsal:

```bash
cd /opt/chokuda
docker compose up -d postgres
docker compose ps postgres
docker compose logs --tail=100 postgres
```

The PostgreSQL volume is independent from `chokuda_data`. Never delete either volume during the migration.

## PostgreSQL schema baseline

The initial PostgreSQL schema is versioned at `migrations/postgres/001_initial_schema.sql`. It covers the 19 current application tables and the columns introduced by the historical SQLite migrations. The migration is designed to be re-runnable with `IF NOT EXISTS` guards and seeds only the two city reference rows.

CI starts a disposable PostgreSQL 17 service, applies this SQL with `ON_ERROR_STOP`, and checks that all 19 public tables exist. This validates the DDL against PostgreSQL itself; it does not mean the application has been switched to PostgreSQL.

For a disposable rehearsal database only:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/postgres/001_initial_schema.sql
```

Do not apply this to the production database yet. The runtime still issues SQLite-specific SQL and expects synchronous `DatabaseSync` behavior.

## Cutover requirements

Do not switch production until all of the following are true:

1. All runtime queries in the API, bot workers, invitation flow, notification delivery, and admin scripts use PostgreSQL.
2. Schema migrations are versioned, repeatable, and tested against an empty database and an upgraded database.
3. A one-time SQLite-to-PostgreSQL importer preserves IDs, foreign keys, unique constraints, timestamps, coupon codes, and all city-scoped data. It verifies per-table row counts and key aggregates.
4. A rehearsal import has been restored and compared without writing to production.
5. Concurrency tests cover coupon claiming/redemption, invitation redemption, wish assignment, notification retries, and duplicate Telegram updates.
6. PostgreSQL backups and restore have been tested independently from uploaded photo/collage files.
7. The final cutover includes a write freeze, final delta import, health check, and a documented rollback path.

A code rollback alone is not sufficient after new writes have been accepted in PostgreSQL. Keep the SQLite source snapshot untouched until the PostgreSQL deployment has passed acceptance.

## Existing SQLite backup

The existing `scripts/backup.sh` still creates a consistent archive of the SQLite database and media volume. Keep it until the PostgreSQL cutover is complete. A separate `pg_dump` backup and restore workflow must be added before production cutover.
