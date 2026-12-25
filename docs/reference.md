# Reference

- [Settings in `.env`](#settings-in-env)
- [Commands](#commands)
- [Roles and rights](#roles-and-rights)
- [Addresses](#addresses)
- [Exports](#exports)
- [Evidence package](#evidence-package)
- [Limits](#limits)

## Settings in `.env`

`.env.example` contains all of them with examples. Restart the app after a change.

| Setting | Required | Default | Meaning |
|---|---|---|---|
| `DATABASE_URL` | yes | | The account `modelcard_app`, with which the app runs |
| `DATABASE_OWNER_URL` | for migrations and tests | | The account `modelcard_owner`. Leave it out while the app runs in production |
| `BETTER_AUTH_SECRET` | yes | | At least 32 random characters. Changing it signs everyone out |
| `BETTER_AUTH_URL` | yes | | The address that people open |
| `TRUSTED_PROXIES` | behind a proxy | none | Addresses or ranges, separated by commas |
| `TIMESTAMP_URL` | no | none | RFC 3161 service. Wins over the Settings page |
| `TIMESTAMP_CERTIFICATES` | no | none | SHA-256 fingerprints, separated by commas. Wins over the Settings page |
| `BLOCKCHAIN_ANCHORING` | no | `off` | `opentimestamps` switches it on |
| `EVIDENCE_KEY_FILE` | no | none | Switches evidence packages on |
| `EVIDENCE_CERTIFICATE_FILE` | no | none | PEM file. Wins over the Settings page |
| `VULNERABILITY_SOURCE` | no | `off` | `osv` switches the check on |
| `VULNERABILITY_PRIVATE_PACKAGES` | no | none | Names that are never sent. `*` stands for any text |
| `VULNERABILITY_PUBLIC_MIRRORS` | no | none | Internal mirrors of public packages |

## Commands

| Command | Contacts outside services | Exit code 1 means |
|---|---|---|
| `pnpm build`, `pnpm start` | no | The app was not built, or did not start |
| `pnpm db:migrate` | no | A migration failed |
| `pnpm create-admin` | no | No account was created |
| `pnpm create-signing-key` | no | No key was created, for example because the file exists |
| `pnpm verify-history [ENTRY]` | no | The history has problems |
| `pnpm anchor-history` | timestamp service, OpenTimestamps | A proof failed, or the history has problems |
| `pnpm check-vulnerabilities [--osv ADDRESS] [--cisa ADDRESS]` | OSV, CISA | The check did not finish. If a source failed or another check is running, nothing was changed. After a database error, some versions can already have new results |
| `pnpm build:tool` | no | `dist/verify-evidence.mjs` was not built |

`ENTRY` is the newest entry from saved output, such as `12:ab34…`. The two addresses are only for mirrors. [Contributing](../CONTRIBUTING.md) lists the commands for development.

## Roles and rights

| | Viewer | Model owner | Approver | Admin |
|---|---|---|---|---|
| Read and export everything | yes | yes | yes | yes |
| Create models, edit, submit, withdraw, reopen | | own | | all |
| Answer findings | | own | | all |
| Add a finding | | own | all | all |
| Approve, reject, confirm answers | | | not own work | **never** |
| Retire | | own | all | all |
| Review queue, Integrity | | | yes | yes |
| Users, Settings | | | | yes |

"Own work" means: being the owner or submitter, or having created or edited the version or answered its findings.

## Addresses

There is **no public API**, and no access with keys. All addresses need a signed-in session.

| Address | Answer |
|---|---|
| `GET /versions/ID/export/pdf` | PDF |
| `GET /versions/ID/export/md` | Markdown |
| `GET /versions/ID/export/json` | JSON |
| `GET /versions/ID/export/cyclonedx` | CycloneDX 1.6 |
| `GET /versions/ID/export/spdx` | SPDX 3.0.1 |
| `POST /versions/ID/evidence` | Evidence package. Adds a history entry, and is refused if it comes from another website |
| `GET /settings/request` | Certificate request for the signing key. Admins only |

## Exports

### JSON

Times are ISO 8601 in UTC, and dates `YYYY-MM-DD`. Missing values are `null` or empty text.

| Field | Content |
|---|---|
| `id`, `modelId` | Permanent IDs of version and model |
| `model`, `version`, `origin`, `provider`, `owner`, `risk` | `origin`: `in_house`, `third_party`. `risk`: `low`, `medium`, `high` |
| `status` | `draft`, `in_review`, `approved`, `rejected`, `retired`, `expired` |
| `conditions`, `approvedBy`, `approvedAt`, `expiresOn` | The approval |
| `createdAt`, `exportedOn`, `exportedAt` | |
| `card` | `purpose`, `outOfScope`, `trainingData`, `evaluation`, `limitations`, `risks`, `contacts` as Markdown |
| `details` | `license`, `baseModel`, `datasets`, `downloadUrl`, `sha256`, `logLocation`, `logRetentionMonths` |
| `components` | Their number. The list itself is in CycloneDX and SPDX |
| `vulnerabilities` | `notice` (texts as in the app), `checkedAt`, `componentsNotChecked`, `serious` (findings) |

**Only `approved` means that a version may be used.** Do not conclude from an empty `serious` list that there are no vulnerabilities: read `notice`.

### CycloneDX

The model is the component in `metadata`, of type `machine-learning-model`. Its software is under `components`, and findings are under `vulnerabilities`.

What CycloneDX has no field for is in properties named `model-card-registry:…`:

| Where | Names |
|---|---|
| Model | `status`, `conditions`, `approvedBy`, `approvedAt`, `expiresOn`, `risk`, `owner`, `origin`, `logLocation`, `logRetentionMonths`, `vulnerabilities` |
| Model card | `outOfScope`, `trainingData`, `evaluation`, `contacts` |
| Component | `internal` |
| Vulnerability | `exploited`, `maliciousPackage`, `changedSinceAnswer` |

| Finding in the app | `analysis.state` |
|---|---|
| Affected | `exploitable` |
| Not affected | `not_affected` |
| Fixed | `resolved` |
| Unanswered, or waiting for confirmation | `in_triage` |

### SPDX

The model is an `ai_AIPackage`. Approval and card sections without a field of their own are `Annotation` elements. The document only claims the AI profile if the version has an approval and a download address, because the profile requires both. Findings are not included.

## Evidence package

A [DSSE](https://github.com/secure-systems-lab/dsse) envelope with an [in-toto](https://in-toto.io) statement, signed with ECDSA P-256 and SHA-256. The schema is in `src/evidence/format.ts`.

| Part | Content |
|---|---|
| `payloadType` | `application/vnd.in-toto+json` |
| `signatures[]` | `sig`, `keyid`, and optionally `certificate`, `intermediates` and `timestamps` for the signature |
| `subject[]` | SHA-256 of the model file, if known, and of the card |
| `predicateType` | `urn:model-card-registry:evidence:v1` |
| `predicate.issuedAt` | When the package was made |
| `predicate.publicKey` | The key that signed. It proves nothing alone: compare its fingerprint |
| `predicate.version` | Status, approval, and the card in `snapshot`: as it was submitted, or as it is now for a draft |
| `predicate.components` | The complete component list, if there is one |
| `predicate.people` | IDs and names of those involved |
| `predicate.chain` | The content hash of **every** history entry, also about other models |
| `predicate.entries` | The complete entries of this version |
| `predicate.proofs` | `.tsr` and `.ots` files as Base64 |

**Canonical JSON** has sorted keys and no spaces. Fields that are not set are left out, and `null` stays. Letters such as "ü" stay as they are, exactly as `JSON.stringify` writes them. In Python, use `ensure_ascii=False`. All hashes are SHA-256 of UTF-8 text, written as 64 hexadecimal characters.

| Hash | Of what |
|---|---|
| Card (`subject`) | `predicate.version.snapshot` as canonical JSON |
| Component list (`snapshot.components.hash`) | Each component as canonical JSON, then the sorted list of these texts as canonical JSON |
| `keyid`, fingerprints of keys | The public key in DER format (SPKI) |

To calculate the chain:

1. Content hash: `content` of the entry as canonical JSON, without `seq`.
2. Link hash: The previous link hash followed by the content hash, as one text. The first entry continues 64 zeros.
3. Outside proofs are about the 64 characters of a link hash as text.

## Limits

| What | Limit |
|---|---|
| Card section | 100,000 characters |
| Detail, dataset list | 2,000 and 20,000 characters |
| Names of models and people, version names | 200 and 50 characters |
| Reasons and conditions | 5,000 characters |
| Component file | 5 MB, 5,000 packages |
| Findings answered or confirmed at once | 500 |
| Passwords | 12 to 128 characters |
| Session | 12 hours |
| Login attempts | 10 per minute for each address |
| Wrong current passwords when changing it | 5, then all sessions of the user end |
| Age of a vulnerability check that counts | 3 days |
| Difference between our clock and a timestamp service | 10 minutes |
