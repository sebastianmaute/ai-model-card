# Tests

| Folder | What | Needs |
|---|---|---|
| `tests/unit` | Rules, files, formats, scripts without a database | Nothing |
| `tests/integration` | Services and commands with PostgreSQL | PostgreSQL, `.env` |
| `tests/e2e` | Whole ways through the app in a browser, accessibility, security policy | A production build |

## Help for tests

These files are in `tests`. No test contacts a real outside service.

| Helper | Purpose |
|---|---|
| `certificate-authority.ts` | A company CA |
| `clock-offset.ts` | Moves the clock, to find tests that depend on today |
| `full-card.ts` | A complete card |
| `osv-service.ts` | Stands in for OSV and CISA |
| `run-script.ts` | Runs a command as a user would |
| `speed.ts` | Limits for tests of speed, which are higher on GitHub |
| `test-calendar.ts` | An OpenTimestamps calendar |
| `timestamp-service.ts` | A timestamp service |
| `integration/helpers.ts`, `integration/finding-helpers.ts` | Users, versions and findings in the database |
| `e2e/helpers.ts`, `e2e/database.ts` | Sessions and data for browser tests |

## Tests that guard the architecture

| Test | Fails if |
|---|---|
| `unit/guards.test.ts` | A page, route or action does not check who is signed in |
| `unit/docs.test.ts` | Links, codemaps, settings or commands in the documents are wrong |
| `unit/version.test.ts` | Version and changelog differ |

Settings and vulnerability browser tests run last, because they change what all tests share. [CLAUDE.md](../../CLAUDE.md) explains more.
