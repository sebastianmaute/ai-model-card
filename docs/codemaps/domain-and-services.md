# Rules and services

The heart of the app. `src/domain` decides, `src/services` loads and saves. The files for vulnerabilities have [their own codemap](vulnerabilities.md).

## `src/domain`

Pure functions without database or web.

| File | Purpose |
|---|---|
| `card.ts` | The seven sections, and which are missing |
| `chain.ts` | Hashes of history entries, and finding breaks |
| `details.ts` | Optional model details, dataset lines, checks of web addresses |
| `errors.ts` | Errors whose message may be shown to users |
| `lifecycle.ts` | Statuses, roles, steps, and who may do them |
| `plain-text.ts` | Removes characters that hide or reverse text |
| `registry-filter.ts` | Filters of the registry page |
| `version-state.ts` | Replays the history of a version, and finds broken rules |

## `src/services`

Each function gets the database and the acting person, and checks the rights itself.

| File | Purpose |
|---|---|
| `anchors.ts` | Gets, completes and lists outside proofs |
| `certificate-settings.ts` | Saves and removes the certificate for signing |
| `components.ts` | Replaces the component list of a draft |
| `evidence.ts` | Collects and signs an evidence package |
| `history.ts` | `record` writes a history entry, `contentOf` decides what its hash covers |
| `input.ts` | Checks input, and turns database errors into messages |
| `integrity.ts` | Checks chain, versions, findings, settings and proofs |
| `locks.ts` | Numbers and order of the PostgreSQL locks |
| `queries.ts` | Lists for pages: registry, review queue, model, history |
| `registry.ts` | Creates models and versions, saves cards, loads versions |
| `settings.ts` | Settings from the history, combined with `.env` |
| `snapshot.ts` | What a reviewer sees, as stored in the history |
| `timestamp-settings.ts` | Tests and trusts timestamp services |
| `users.ts` | Accounts and passwords |
| `workflow.ts` | Submit, withdraw, reopen, approve, reject, retire |

## `src/db`

| File | Purpose |
|---|---|
| `auth-schema.ts` | Tables of Better Auth, including `users` |
| `client.ts` | Connection to PostgreSQL |
| `columns.ts` | Column types that several tables share |
| `schema.ts` | All other tables, and the types of snapshots |
