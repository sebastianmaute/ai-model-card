# Files and proofs

What leaves the app as a file, and what proves that the history is genuine. [Evidence](../evidence.md) explains how to use it, and the [reference](../reference.md#evidence-package) describes the format.

## `src/exports`

| File | Purpose |
|---|---|
| `cyclonedx.ts` | CycloneDX 1.6 |
| `data.ts` | What all formats receive |
| `facts.ts` | Rows and warnings at the top of readable exports |
| `findings.ts` | Findings and notices for exports |
| `formats.ts` | List of formats. New ones are added here |
| `json.ts` | JSON |
| `license.ts` | Recognises SPDX licence expressions |
| `markdown.ts` | Markdown |
| `pdf.ts` | PDF |
| `spdx.ts` | SPDX 3.0.1 |

## `src/evidence`

`check.ts` and what it imports is also part of the offline tool.

| File | Purpose |
|---|---|
| `certificate-request.ts` | Request for the company's CA |
| `certificate.ts` | Reads and checks certificates |
| `check.ts` | All checks of a package |
| `components.ts` | Checks the component list and names open findings |
| `findings.ts` | Results of checks: passed, failed, note |
| `format.ts` | Schema of a package |
| `signing.ts` | Signs and checks with ECDSA P-256 |

## `src/anchors`

| File | Purpose |
|---|---|
| `fetch-proof.ts` | Asks a timestamp service or calendar |
| `opentimestamps.ts` | Proofs in the Bitcoin blockchain |
| `ots-format.ts` | File format of OpenTimestamps |
| `proof-error.ts` | Error of a proof |
| `rfc3161.ts` | Timestamps from RFC 3161 services |

## `scripts`

| File | Command or purpose |
|---|---|
| `anchor-history.ts` | `pnpm anchor-history` |
| `check-vulnerabilities.ts` | `pnpm check-vulnerabilities` |
| `create-admin.ts` | `pnpm create-admin` |
| `create-signing-key.ts` | `pnpm create-signing-key` |
| `prompt.ts` | Questions in the terminal |
| `setup-db.sql` | Creates the database and its two accounts, once |
| `changes-since.sql` | Lists what was changed after a certain history entry, for restoring a backup |
| `trust-text.ts` | Says which timestamp certificates are trusted |
| `verify-history.ts` | `pnpm verify-history` |

## `tools`

| File | Purpose |
|---|---|
| `build.mjs` | Bundles the offline tool into one file (`pnpm build:tool`) |
| `verify-evidence.ts` | The offline tool for auditors |
