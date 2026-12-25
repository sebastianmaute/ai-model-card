# Settings for Timestamps and Certificates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins choose the timestamp provider and add the CA's certificate on a Settings page, while values in `.env` still win.

**Architecture:** There is no settings table. The newest history entry with the action `change_settings` holds the complete settings, so the hash chain protects them. `src/services/settings.ts` reads and changes them; `effectiveSettings` puts `.env` on top, and is the only place that the app and the commands get these values from.

**Tech Stack:** As before (Next.js 16, Drizzle, `pkijs`, Zod, Vitest, Playwright). No new packages.

**Spec:** [2026-12-24-app-settings-design.md](../specs/2026-12-24-app-settings-design.md)

## Global Constraints

- The rules in `CLAUDE.md` apply, especially: `record` is the last statement of a transaction, pages call `requireActor`, actions run in `runAsActor`, times come from the app's clock, logs contain no error messages.
- Only admins may change settings, and only admins and approvers may read them. Services check this themselves.
- `.env` wins for each of `TIMESTAMP_URL`, `TIMESTAMP_CERTIFICATES`, `EVIDENCE_CERTIFICATE_FILE` separately.
- The private key never leaves its file: not in results, errors, history, logs or page data.
- An upload has at most 100 KB and 10 certificates. The warning starts 30 days before the end. The page shows the latest 100 changes.
- `contentOf` and `canonicalJson` do not change, so existing entries and packages stay valid.
- Test runs never contact a real provider. Each task ends with `pnpm check` and a commit.

## Review Focus

1. An address that redirects, answers slowly or sends a huge or wrong answer: a clear message, nothing saved (Task 2).
2. A certificate file from Windows: CRLF line ends, a byte order mark, text around the certificates, or the CA's certificates before the own one (Task 3: the first three work, the last is refused with a reason).
3. The provider changes its certificate between Test and Save: refused, nothing saved (Task 2).
4. The signing key is replaced, missing or unreadable while a certificate is stored: the Settings and version pages still open, and the message says why no package can be made (Tasks 3 and 4).
5. Two admins save different parts at the same moment: both changes survive (Task 1).

---

### Task 1: Settings in the history

**Files:**
- Create: `src/services/settings.ts`, `src/services/locks.ts`, `drizzle/0010_app_settings.sql` (generated)
- Modify: `src/db/schema.ts`, `src/lib/labels.ts`, `src/services/history.ts`, `src/services/vulnerability-check.ts`, `src/services/integrity.ts`
- Test: `tests/integration/settings.test.ts`

**Interfaces:**
- Produces in `schema.ts`: `TrustedSigner = Readonly<{ fingerprint: string; signer: string; issuer: string; expires: string }>` (`expires` is an ISO time); `SettingsSnapshot = Readonly<{ settings: Readonly<{ timestampUrl: string | null; trustedSigners: readonly TrustedSigner[] | null; certificates: readonly string[] }> }>`, added to `EntrySnapshot`; the action `"change_settings"`, label "Settings changed".
- `trustedSigners` is `null` if nobody ever chose any (then any signer is accepted), and `[]` if none is trusted.
- Produces `locks.ts` with all three lock numbers: history `4_207_001`, vulnerability check `4_207_002`, settings `4_207_003`.
- Produces in `settings.ts`:
  - `type AppSettings = SettingsSnapshot["settings"]`, `NO_SETTINGS: AppSettings`
  - `storedSettings(db: DbOrTx): Promise<AppSettings>`
  - `changeSettings(db: Db, actor: Actor, change: (current: AppSettings) => AppSettings): Promise<void>`
  - `settingsHistory(db: Db, actor: Actor): Promise<SettingsHistoryRow[]>` with `{ id, at, actorName, settings }`, newest first, at most `SETTINGS_HISTORY_LIMIT = 100`

- [ ] **Step 1: Write the failing tests**

- "without a change, nothing is set": `storedSettings` equals `{ timestampUrl: null, trustedSigners: null, certificates: [] }`.
- "a change is stored in the history with the admin's name": after `changeSettings`, `storedSettings` returns the new values, there is one entry with action `change_settings`, and `verifyHistory(db)` has no problems.
- "changing a stored setting directly is noticed": with the owner's account, update the entry's snapshot as `integrity.test.ts` does; `verifyHistory` reports "Entry 1 was changed after it was written."
- "two changes at the same moment both survive": `Promise.all` of one that sets `timestampUrl` and one that sets `certificates`; both are set afterwards.
- "a change without an effect adds no entry".
- "only admins change settings": viewer, owner and approver get `PermissionDenied` from `changeSettings`; viewer and owner also from `settingsHistory`.
- "a change by someone who was not an admin is reported": insert the entry past the service; `verifyHistory` reports it. A change by an admin who later got another role is not reported.
- "saving does not wait for a running vulnerability check": hold the lock of the check, and save.
- "other entries still need a subject": inserting an entry with action `edit` and no model or user violates `history_entries_has_subject`.

- [ ] **Step 2: Run them.** `pnpm test:int settings`. Expected: FAIL, because `@/services/settings` does not exist.

- [ ] **Step 3: Implement.** Extend `history_entries_has_subject` with `OR action = 'change_settings'`, and add a partial index `history_entries_settings` on `seq` for this action. Run `pnpm db:generate --name app_settings` and `pnpm db:migrate`. `changeSettings` first takes its own lock from `locks.ts`, then reads, changes and calls `record`.

- [ ] **Step 4: Run them again.** Expected: PASS. Then `pnpm check`. Expected: exit 0.

- [ ] **Step 5: Commit.** `feat: keep settings in the history`

### Task 2: Test and trust a timestamp provider

**Files:**
- Create: `src/services/timestamp-settings.ts`
- Modify: `src/anchors/rfc3161.ts` (`Timestamp` gains `expires: Date`), `src/services/settings.ts`
- Test: `tests/integration/timestamp-settings.test.ts`, `tests/unit/rfc3161.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces in `settings.ts`: `type ServerSettings = Pick<Env, "TIMESTAMP_URL" | "TIMESTAMP_CERTIFICATES" | "EVIDENCE_CERTIFICATE_FILE">`.
- Produces in `timestamp-settings.ts` (all throw `PermissionDenied` for others than admins):
  - `testProvider(actor: Actor, url: string): Promise<TrustedSigner>`
  - `trustProvider(db: Db, actor: Actor, input: { url: string; fingerprint: string }, server: ServerSettings): Promise<void>`
  - `trustStoredSigner(db: Db, actor: Actor, fingerprint: string, server: ServerSettings): Promise<void>` for a certificate that signed a stored proof
  - `unexpectedSigners(db: Db, actor: Actor, trusted: readonly string[]): Promise<TrustedSigner[]>`: signers of stored proofs that are not in the list
  - `switchProviderOff(db: Db, actor: Actor, server: ServerSettings): Promise<void>`
  - `removeSigner(db: Db, actor: Actor, fingerprint: string, server: ServerSettings): Promise<void>`

- [ ] **Step 1: Write the failing tests** (with `createTimestampService` and `startServer`)

- "testing shows the signer and saves nothing": equals signer "Test Timestamp Service", issuer "Test CA", the fingerprint and the expiry date; the history stays empty.
- "trusting saves the address and the certificate".
- "a provider with another certificate than the one shown is refused": the server changes its service between test and save; message "The provider now uses another certificate. Test it again."; nothing saved.
- "earlier certificates stay trusted when the provider changes".
- "trusting the same certificate twice lists it once".
- `test.each` for wrong providers: `ftp://` address, text that is not an address, an address with user name or password, a closed port, status 500, a redirect, an answer that is not a timestamp, a signer without the timestamp purpose. Each gives a `ValidationFailed` for the field `url`, and saves nothing.
- "values set on the server cannot be changed": with `TIMESTAMP_URL` set, switching off and trusting another address are refused with "This is set on the server.", but trusting the certificate of that address saves only the certificate; with `TIMESTAMP_CERTIFICATES` set, `removeSigner` is refused, and `trustProvider` accepts only a certificate from that list.
- "the last trusted certificate cannot be removed while a provider is set", also if that provider comes from `TIMESTAMP_URL`; after switching off, it can.
- "after the last certificate was removed, its proofs count as unexpected", and not as "Signer not checked".
- "a certificate from a stored proof can be trusted again", and one that signed none is refused.
- "the signers that would become unexpected are named" before the first one is trusted.
- "strange names are stored as plain text": a signer name with a null character is saved through `shortText`.
- "only admins" for all functions.

- [ ] **Step 2: Run them.** `pnpm test:int timestamp-settings`. Expected: FAIL, module missing.

- [ ] **Step 3: Implement.** The content for a test is `randomBytes(32)`. A `ProofError` becomes a `ValidationFailed` with its message. `requestFromSigner` already refuses a clock that differs by more than 10 minutes. The functions that take trusted signers accept `null` for "any". Requests happen before the transaction, never inside it. `fetchBytes` already refuses redirects, slow answers and answers over 1 MB.

- [ ] **Step 4: Run them again,** then `pnpm check`. Expected: PASS, exit 0.

- [ ] **Step 5: Commit.** `feat: test and trust a timestamp provider`

### Task 3: Certificate request and upload

**Files:**
- Create: `src/evidence/certificate-request.ts`, `src/services/certificate-settings.ts`
- Modify: `src/evidence/certificate.ts`
- Test: `tests/unit/certificate-request.test.ts`, `tests/integration/certificate-settings.test.ts`

**Interfaces:**
- Consumes: Task 1, `ServerSettings` from Task 2.
- Produces:
  - `createRequest(key: KeyObject, subject: { name: string; organisation?: string }): Promise<string>` (PEM, PKCS#10, SHA-256)
  - in `certificate.ts`: `checkCertificates(text: string, key: KeyObject, now: Date): string[]`, which throws a `CertificateError`; `readCertificates` uses the same rules for form and key, and keeps its messages; `describeCertificate(pem: string): CertificateDetails` with `{ name, issuer, expires: Date }`
  - in `certificate-settings.ts`: `saveCertificate(db, actor, text, key, server): Promise<void>`, `removeCertificate(db, actor, server): Promise<void>`
  - `EXPIRY_WARNING_DAYS = 30`, `expiryWarning(expires: Date, now: Date): string | null`

- [ ] **Step 1: Write the failing unit tests**

- "openssl accepts the request": `openssl req -verify -noout -subject` on the file exits with 0 and names "Model Card Registry"; skipped only where `openssl` is missing. A second test without `openssl` reads it with `pkijs`: `verify()` is true, the public key is the signing key's, and the text contains no "PRIVATE".
- "names with special characters stay complete": `Müller, "R&D" / KI+` comes back unchanged. An empty name, one over 64 characters or one with control characters is refused.
- "a normal file from Windows works": CRLF, byte order mark and text before and after the certificates.
- `test.each` for refused files with these reasons:

| File | Message |
|---|---|
| contains "PRIVATE KEY" | "This file contains a private key. Treat that key as exposed. Nothing was saved." |
| no certificate | "This file contains no certificate in PEM format." |
| damaged | "This file contains a damaged certificate." |
| other key, or a CA first | "The first certificate must be the one for this app's signing key." |
| expired or not valid yet | "The certificate is not valid now." |
| may not sign | "The certificate may not be used to sign documents." |
| a later certificate did not issue the one before it | "The certificates do not belong together. Add those between yours and the CA, in this order." |
| over 100 KB, or over 10 certificates | "This file is too large." |

- "the warning starts 30 days before the end": none at 31 days, "expires on …" at 30 days, "has expired" afterwards.

- [ ] **Step 2: Write the failing integration tests:** saving stores the chain and the history has no problems; a refused file stores nothing, and a file with a private key appears neither in the database nor in `console.error`; remove works; both are refused with `EVIDENCE_CERTIFICATE_FILE` set; only admins.

- [ ] **Step 3: Run both.** Expected: FAIL, modules missing.

- [ ] **Step 4: Implement** with `pkijs.CertificationRequest`; `maySign` and `isValidAt` exist already.

- [ ] **Step 5: Run both again,** then `pnpm check` and `pnpm build:tool`. Expected: PASS, exit 0, and the offline tool still builds.

- [ ] **Step 6: Commit.** `feat: request and store a certificate for the signing key`

### Task 4: Use the settings everywhere

**Files:**
- Modify: `src/services/settings.ts`, `src/services/anchors.ts`, `src/lib/evidence-key.ts`, `src/app/(app)/versions/[id]/evidence/route.ts`, `src/app/(app)/integrity/page.tsx`, `scripts/anchor-history.ts`, `scripts/verify-history.ts`
- Test: `tests/integration/effective-settings.test.ts`, `tests/integration/anchors.test.ts`, `tests/integration/evidence.test.ts`, `tests/unit/evidence-key.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3.
- Produces:
  - `type Sourced<T> = Readonly<{ value: T; isFromServer: boolean }>`
  - `effectiveSettings(db: DbOrTx, server: ServerSettings): Promise<{ timestampUrl: Sourced<string | null>; signers: Sourced<readonly string[] | null>; certificates: Sourced<readonly string[]> }>`; for `EVIDENCE_CERTIFICATE_FILE` the caller reads the file, so `certificates.value` is empty then
  - `anchorSettings(db: DbOrTx, env: Env): Promise<AnchorSettings>`
  - `evidenceSigner(db: Db): Promise<Signer | null>`
  - `evidenceStatus(db: DbOrTx): Promise<{ state: "off" | "ready" } | { state: "unusable"; message: string }>`, which never throws because of a file; the version, Settings and Integrity pages use it

- [ ] **Step 1: Write the failing tests**

- "each value on the server wins on its own": all eight combinations of the three settings.
- "the daily command uses the provider from the app": run `scripts/anchor-history.ts` with `run-script.ts` and without `TIMESTAMP_URL`; output contains "proof added".
- "the check reports a signer that is no longer trusted": `scripts/verify-history.ts` exits with 1 after `removeSigner`.
- "a package is signed with the certificate from the app": `checkEvidence` with `ca`, `signer` and `timestampSigners` has no failed finding.
- "a missing key or certificate file does not break pages": `evidenceStatus` returns "unusable" with a message that names the setting, not the path.
- "the commands say whom they trust": both print the trusted fingerprints and "set on the server" or "set in the app".
- "a certificate that no longer fits the key stops the package" (in a new file `tests/integration/evidence-route.test.ts`, because `evidence.test.ts` replaces the signer; the route has to call `evidenceSigner` inside its `try`): the route answers 409 with "The stored certificate belongs to another signing key. An administrator can replace it on the Settings page."
- "without settings in the app, everything works as before": the existing tests stay unchanged apart from the new parameters.

- [ ] **Step 2: Run them.** Expected: FAIL, `effectiveSettings` does not exist.

- [ ] **Step 3: Implement.** `tests/run-script.ts` and `playwright.config.ts` blank all three settings, so that a developer's `.env` changes nothing. The command's text without proofs becomes "No outside proofs are switched on. Choose a provider on the Settings page, or set TIMESTAMP_URL or BLOCKCHAIN_ANCHORING." After this, `grep -rn "TIMESTAMP_\|EVIDENCE_CERTIFICATE_FILE" src scripts` finds the values only in `env.ts`, `settings.ts` and `evidence-key.ts`, and in messages.

- [ ] **Step 4: Run them again,** then `pnpm check`. Expected: PASS, exit 0.

- [ ] **Step 5: Commit.** `feat: use the settings from the app for proofs and packages`

### Task 5: Settings page

**Files:**
- Create: `src/app/(app)/settings/page.tsx`, `src/app/(app)/settings/actions.ts`, `src/app/(app)/settings/request/route.ts`, `src/components/provider-form.tsx`, `src/components/certificate-form.tsx`
- Modify: `src/components/app-nav.tsx`, `src/app/(app)/integrity/page.tsx`, `playwright.config.ts`, `tests/e2e/a11y.spec.ts`
- Test: `tests/integration/settings-actions.test.ts`, `tests/e2e/settings.spec.ts`

**Interfaces:**
- Consumes: Tasks 1 to 4.
- Produces: `testProviderAction(url)`, `trustProviderAction({ url, fingerprint })`, `switchProviderOffAction()`, `removeSignerAction(fingerprint)`, `saveCertificateAction(text)`, `removeCertificateAction()`; `GET /settings/request?name=…&organisation=…` downloads `model-card-registry.csr`.

What the admin sees:

```
Settings
Timestamp provider
  Address  [http://timestamp.example.com        ]  [Test]
  Signed by "Example TSA", issued by "Example CA", expires 12 May 2029
  Fingerprint 3f9a…  Compare it with the one that the provider publishes.
  [Trust and save]   [Switch off]
  Trusted certificates: signer | issuer | expires | fingerprint | [Stop trusting]
Certificate from your CA
  Model Card Registry, issued by "Company CA", expires 3 March 2027    [Remove]
  [Download request]   [Upload certificate]
Changes: when | by | provider | trusted certificates | certificate
```

- [ ] **Step 1: Write the failing action and route tests:** each action works for an admin; every action and the route refuse other roles; without a session the actions answer "session ended" and the route redirects; the route answers 404 without a signing key; an upload over 100 KB is refused with "This file is too large."

- [ ] **Step 2: Write the failing browser tests**

- "an admin trusts a provider, gets a certificate and downloads a package": starts a timestamp service on a free port; tests, sees the signer, saves; downloads the request; `createCa` certifies the key; uploads; downloads a package; `checkEvidence` with `ca` and `signer` has no failed finding.
- "Trust and save appears only after a test, and disappears when the address changes".
- "stop trusting asks first and says what happens": the text contains "will be reported as "unexpected signer"".
- "others do not see the page": no link, and `/settings` shows "not found".
- "an approver sees the trusted certificates on Integrity, but no buttons".
- `/settings` is added to the accessibility test.

This file changes settings for the whole installation, so it is a Playwright project of its own ("settings") that depends on "journey", and its tests run one after the other (`test.describe.configure({ mode: "serial" })`).

- [ ] **Step 3: Run them.** `pnpm test:int settings-actions`, `pnpm test:e2e`. Expected: the new ones FAIL, because the page is missing.

- [ ] **Step 4: Implement.** Values from the server show "Set on the server" instead of their form. The browser reads the chosen file and sends its text. The expiry warning is shown on Settings and Integrity. Integrity also shows approvers the trusted certificates and latest changes, so `settingsHistory` allows approvers to read.

- [ ] **Step 5: Run them again,** then `pnpm check`. Expected: PASS, exit 0.

- [ ] **Step 6: Commit.** `feat: add the settings page`

### Task 6: Documentation and final checks

**Files:** Modify `README.md`, `.env.example`, `CLAUDE.md`

- [ ] **Step 1: Describe both ways** in the README: the page first, then `.env` and why it protects better; replace the `openssl` steps with **Download request** and keep `openssl` as the second way; correct "This is the only connection that the web app itself makes to the outside", since testing a provider is another. In `.env.example`, say for each of the three values that it wins over the page.
- [ ] **Step 2: Add rules to `CLAUDE.md`:** the newest `change_settings` entry is the setting; use only `effectiveSettings`; the lock order is settings, then history.
- [ ] **Step 3: Run everything.** `pnpm check`, `pnpm test:coverage`, `VITEST_CLOCK_OFFSET_DAYS=400 pnpm vitest run`, `pnpm test:e2e`. Expected: all exit 0, coverage at least 80%.
- [ ] **Step 4: Commit.** `docs: describe the settings page`
