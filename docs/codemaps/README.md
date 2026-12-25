# Codemaps

Where to find what in the code. Every source file is listed exactly once, and `tests/unit/docs.test.ts` fails if one is missing. [Architecture](../architecture.md) explains how the parts work together.

| Codemap | Folders |
|---|---|
| [Rules and services](domain-and-services.md) | `src/domain`, `src/services`, `src/db` |
| [Web app](web-app.md) | `src/app`, `src/components`, `src/lib`, `src/proxy.ts` |
| [Files and proofs](files-and-proofs.md) | `src/exports`, `src/evidence`, `src/anchors`, `scripts`, `tools` |
| [Vulnerabilities](vulnerabilities.md) | `src/domain/vulnerabilities`, `src/sbom`, `src/sources`, and the services for findings |
| [Tests](tests.md) | `tests` |

## Start here

| Question | File |
|---|---|
| Who may do what? | `src/domain/lifecycle.ts` |
| What happens on approval? | `src/services/workflow.ts` |
| What does the history protect? | `src/services/history.ts`, `src/services/snapshot.ts` |
| When does the integrity check complain? | `src/services/integrity.ts`, `src/domain/version-state.ts` |
| Is a version free of known vulnerabilities? | `src/domain/vulnerabilities/summary.ts` |
| Which settings are there? | `src/lib/env.ts`, `src/services/settings.ts` |
| Which tables are there? | `src/db/schema.ts` |
| What does the text on a page say? | `src/lib/labels.ts`, or the page itself |

## Other folders

| Folder | Content |
|---|---|
| `assets` | Font for PDFs, with its licence |
| `drizzle` | Migrations. Never change one that has been released |
| `docs/superpowers` | Designs and plans from the time of building |
| `src/components/ui` | Basic elements from shadcn/ui |
