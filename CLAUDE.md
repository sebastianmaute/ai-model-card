# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `pnpm dev`, `pnpm build`, `pnpm start`
- `pnpm check`: lint, types, unit and integration tests in parallel. Needs PostgreSQL and `.env`.
- `pnpm test:e2e`: builds, then runs Playwright against the production build, because the security policy differs in development.
- One test: `pnpm test:unit chain`, `pnpm test:int workflow -t "approve records"`, `pnpm exec playwright test journey` (run `pnpm build` first).
- `pnpm test:coverage`: fails below 80%. Leaves out pages and components, which only the browser tests cover.
- `VITEST_CLOCK_OFFSET_DAYS=400 pnpm vitest run`: finds tests that depend on today's date.
- `pnpm db:generate --name NAME`, then `pnpm db:migrate`.

## Layers

`src/domain` (pure rules, imports nothing from Next.js, Drizzle or Better Auth) → `src/services` (load, apply the rules, write) → pages, `actions.ts` and `route.ts` files (thin). `src/exports`, `src/anchors` and `src/evidence` turn data into files and proofs. `src/sbom` reads component files, and `src/sources` asks outside services about vulnerabilities, only from `scripts/check-vulnerabilities.ts`.

`src/evidence/check.ts` is also bundled into the offline tool (`tools/`), so nothing it imports may need the database, settings or Next.js.

The codemaps in `docs/codemaps` list every source file with its purpose: update them when you add, rename or remove one. `CONTRIBUTING.md` says which document belongs to which kind of change. `tests/unit/docs.test.ts` checks links, codemaps, settings and commands.

## Rules that span several files

- **`expired` is never stored.** `effectiveStatus` calculates it from the expiry date (valid through that day, UTC). `hasStatus` in `queries.ts` repeats the rule in SQL for correct totals. Change both.
- **History is written in the same transaction as the change**, by `record`, and must be the last statement, because it holds a lock that all writers wait for. Changes to findings return their entries to `changeFindings`, which writes them. Lock rows before it only with `.for("no key update")`: `FOR UPDATE` causes deadlocks with entries that refer to the row. The hash chain covers every field in `contentOf`. Changing `contentOf`, `canonicalJson` or `snapshotOf` breaks the check of existing entries and packages.
- **Everything a reviewer sees belongs in `snapshotOf`.** Otherwise it can be changed after approval without anyone noticing. `src/domain/version-state.ts` replays the history, compares it with the stored version, and reports entries that break the rules in `lifecycle.ts`. Change both.
- **Who may approve** depends on the history: not the owner, the submitter, or anyone who created or edited the version. `factsOf` collects this for `can` and `check` in `lifecycle.ts`. Admins never approve.
- **Every page and route calls `await requireActor()` itself, and every action runs in `runAsActor`**, since layouts and the proxy do not protect them. Actions must not redirect to the login page, because typed text would be lost. `tests/unit/guards.test.ts` enforces this, and that server actions live in files called `actions.ts`.
- **Only `summaryOf` decides whether a version has no known vulnerabilities**, and only `noticeOf` turns that into text. Everything that was not checked must stay visible: "nothing found" because nothing was asked is the worst mistake here.
- **`findings.status` and `has_changed` repeat the result of `stateOf`**, so that lists can count in SQL. Write both with `storedStateOf` after every event and check. `isSeriousInSql` repeats `isSerious`. The integrity check compares them with the history.
- **A check records which findings it renames or joins** (`renamed` and `joined` in its history entry). The integrity check reports every other change of what a finding is about, including its component key (`finding-integrity.ts`).
- **Answering findings counts as working on the version** (`WORK_ACTIONS` in `lifecycle.ts`), so whoever did it can neither confirm nor approve.
- **A new source of vulnerabilities** implements `VulnerabilitySource` in `src/sources/source.ts`. It answers completely or throws a `SourceError`, says "unknown" for what it does not cover and "refused" for a single question that it does not accept, and sends nothing but the `Lookup`. Choose it in `env.ts` and `scripts/check-vulnerabilities.ts`.
- **Names go through `line` in `input.ts`**, which removes characters that hide or reverse text. Longer texts go through `text`.
- **Browser code must not reach `node:crypto`**, because its replacement breaks the security policy. In `src/domain/vulnerabilities`, only `ecosystems.ts`, `finding.ts` and `summary.ts` are safe there; from the others import types only.
- **Settings from the app have no table.** The newest `change_settings` entry in the history is the setting, so write it only with `changeSettings`. `.env` wins for each value: read them only through `effectiveSettings`. `trustedSigners` is `null` if nobody ever chose any (any signer is accepted), and `[]` if none is trusted.
- **PostgreSQL lock numbers** are in `src/services/locks.ts`. Take the settings lock before the history lock.
- **`package.json` is the only place for the version** (`src/lib/version.ts` reads it). Changes that users or operators notice go into `CHANGELOG.md` under `## [Unreleased]`, which also defines major, minor and patch. Never show the version to people who are not signed in.
- **All times come from the app's clock**, never from the database, so that tests can move it.
- **The Better Auth admin plugin is not used.** It would add its own endpoints that change users without a history entry. `users.ts` does this instead, and protects the last active admin.
- **New tables need explicit rights** for `modelcard_app` in a hand-written part of the migration, as in `drizzle/0001_*.sql` and `0004_*.sql`.
- **Strict content security policy:** `src/proxy.ts` creates a nonce per request, so pages cannot be prerendered. Radix components that add style elements need it (`style-nonce.tsx`, `csp-nonce.ts`).
- **Logs never contain error messages**, because these can include user data. Use `logError`.

## Tests

- Integration tests use one database per worker and empty it before each test. Browser tests share one database, so use `uniqueName`.
- `seedVersion` in browser tests writes past the services. Except for `in_review`, such versions have no history, and the integrity check reports them.
- Tests never contact OSV or CISA. `tests/osv-service.ts` stands in for both. They never contact a real timestamp provider either: use `createTimestampService`.
- `vulnerability-journey.spec.ts` runs after the other browser tests, because the command it starts checks every version in the shared database. `settings.spec.ts` runs last, because it changes the settings for all of them.
- PostgreSQL messages depend on the server's language. Compare error codes.
