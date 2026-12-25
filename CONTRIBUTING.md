# Contributing

How to work on the code. [Architecture](docs/architecture.md) explains how it is built, and the [codemaps](docs/codemaps/README.md) where to find what. Report security problems as described in the [security policy](SECURITY.md).

## Set up

Follow [Set up](README.md#set-up) in the README, and keep `DATABASE_OWNER_URL` in `.env`: the tests need it. For browser tests, run `pnpm exec playwright install chromium` once.

The tests create their own databases `modelcard_test_1` to `modelcard_test_8` and `modelcard_e2e`, and never touch `modelcard`.

## Commands

| Command | Effect |
|---|---|
| `pnpm dev` | Starts the app and reloads it after changes |
| `pnpm check` | Lint, types, unit and integration tests |
| `pnpm lint`, `pnpm typecheck` | Only these |
| `pnpm test:unit NAME`, `pnpm test:int NAME` | Tests in files whose path contains NAME |
| `pnpm test:e2e` | Production build and browser tests |
| `pnpm test:coverage` | Unit and integration tests. Fails below 80% |
| `pnpm db:generate --name NAME` | New migration after a change in `src/db/` |
| `VITEST_CLOCK_OFFSET_DAYS=400 pnpm vitest run` | Finds tests that depend on today's date |

## Make a change

1. Create a branch.
2. Write a test that fails, then the code.
3. Update the documents, and `CHANGELOG.md` under `## [Unreleased]` if users or operators notice the change.
4. Run `pnpm check`, and `pnpm test:e2e` if a page changed.
5. Open a pull request. Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), such as `fix: keep the text after a failed save`. GitHub then repeats lint, types and all tests on Linux (`.github/workflows/checks.yml`).

Your name and email address become part of every commit, and stay visible in a public repository. GitHub can [hide your address](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address).

Actions in `.github/workflows` are pinned to a full commit, because a tag can be moved to other code. Dependabot suggests updates for them and for the packages.

### Rules that are easy to break

[CLAUDE.md](CLAUDE.md) lists all of them, for people as well as for AI assistants. The most important ones:

- Rules belong in `src/domain`, not in pages.
- Every page and route calls `await requireActor()`, and every action runs in `runAsActor`.
- A change and its history entry are in the same transaction, and `record` comes last.
- What a reviewer sees belongs in `snapshotOf`.
- A new table needs rights for `modelcard_app` in its migration.
- Logs contain no error messages. Use `logError`.
- Tests never contact real outside services.

### Style

- Never change objects. Create new ones.
- Files stay below 800 lines, functions below 50.
- Texts for users are short and in plain English. An error says what to do next.

## Documents

| Document | Change it when |
|---|---|
| [User guide](docs/user-guide.md) | A page, button or status changes |
| [Operations](docs/operations.md), [Reference](docs/reference.md), `.env.example` | A setting, command, limit or format changes |
| [Security and privacy](docs/security-and-privacy.md) | Other data is stored or leaves the network |
| [Known limits](docs/known-limits.md) | You find or remove one |
| [Codemaps](docs/codemaps/README.md) | A file is added, renamed or removed |
| [Architecture](docs/architecture.md) | Parts or their relations change |

`tests/unit/docs.test.ts` finds broken links, files missing from the codemaps, settings missing from the reference, and commands missing from the tables in the reference and in this document.

## Release a version

The numbers follow [Semantic Versioning](https://semver.org/). [CHANGELOG.md](CHANGELOG.md) says what counts as major, minor and patch here.

1. Choose the number, enter it as `version` in `package.json`, and turn `## [Unreleased]` in the changelog into `## [1.2.3] - 2026-12-31`. A test fails if the two numbers differ.
2. Run `pnpm check` and `pnpm test:e2e`, and merge into `main`.
3. Mark that commit: `git tag -a v1.2.3 -m "Version 1.2.3"`, then `git push origin v1.2.3`.

## Licence

The app is under the [EUPL 1.2](LICENSE). Contributions are accepted under the same licence. Do not add code that you may not pass on, and name the origin of code that you copied in the first line of the file.
