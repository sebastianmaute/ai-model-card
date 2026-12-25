# Model Card Registry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an internal web app that documents AI/ML models as model cards and shows which versions are approved for use.

**Architecture:** A pure domain layer holds the status, permission and card rules. Services load data, apply those rules, and write the change plus its history entry in one transaction. Next.js pages and server actions are thin and only call services.

**Tech Stack:** TypeScript, Next.js 16 (App Router), React 19, shadcn/ui, Tailwind CSS 4, PostgreSQL 17+, Drizzle ORM with `pg`, Better Auth, Zod, react-markdown, pdfkit, Vitest, Playwright, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-24-model-registry-design.md`

## Global Constraints

- Runs on Windows with Node 26 and PostgreSQL 17+, without Docker.
- Keep the TypeScript and ESLint versions that `create-next-app` selects. Do not upgrade them separately, because Next.js and its lint rules must support them. TypeScript runs in `strict` mode.
- `src/domain/` imports nothing from Next.js, Drizzle or Better Auth. Domain values are `readonly` and never mutated.
- Service write functions own their transaction and write the history entry inside it.
- Every page, server action and route handler calls `requireActor()` itself. A check in a layout or proxy is not enough.
- Dates without a time are `YYYY-MM-DD` strings. "Today" is the current UTC date, passed in as `today`. A version is valid through its expiry date and expired from the following day.
- Stored statuses: `draft`, `in_review`, `approved`, `rejected`, `retired`. `expired` is only ever computed.
- Risks: `low`, `medium`, `high`. Origins: `in_house`, `third_party`. Roles: `viewer`, `model_owner`, `approver`, `admin`; one per user.
- Settings come from the environment: `DATABASE_URL` (as `modelcard_app`), `DATABASE_OWNER_URL` (as `modelcard_owner`; migrations and tests only), `BETTER_AUTH_SECRET` (at least 32 characters), `BETTER_AUTH_URL`, and the optional `TRUSTED_PROXIES` (comma-separated addresses or ranges). Next.js loads `.env` itself; `drizzle.config.ts`, Vitest and scripts load it explicitly, and scripts run with `tsx --env-file=.env`.
- Never print or commit credentials. `.env` is ignored by Git.
- Integration tests run in parallel, with one migrated database per Vitest worker (at most 4). They run queries as `modelcard_app`, so missing database rights show up in tests.
- Coverage of `src/domain`, `src/services` and `src/exports` is at least 80%. Commits use `feat:`, `test:`, `docs:` and similar prefixes.

## Reuse from AI PM Cockpit

Source: the project folder of AI PM Cockpit, version 1.23.1, commit `ee38b51e9`. Read from it only; never change it, and never read its `.env.local`. Copy the code, without a runtime dependency between the projects. Each copied or adapted file starts with a comment naming its source file and version. Leave out references to that project's internal register (`§…`) and features this app lacks.

| Source | Goes to | Change | Task |
|---|---|---|---|
| `eslint.config.mjs` | `eslint.config.mjs` | Keep the pinned React version, read from `react/package.json`, which works around an ESLint 10 crash, and never set `flowVersion`; drop project-specific ignores and rules | 1 |
| `src/test/clock-offset.ts` | `tests/clock-offset.ts` | Copy, with its hookup from `vitest.setup.ts`. `VITEST_CLOCK_OFFSET_DAYS=400` then runs the tests 400 days ahead, which finds tests that pass only until a fixed date is reached | 1 |
| `src/app/globals.css` | `src/app/globals.css` | Take the light `:root` colours and map shadcn/ui's variables to them. For text use only `--foreground`, `--ui-dark-blue` and the `-strong` colours, plus `#4f5f6f` for muted text, because the cockpit's muted colour equals its body colour. These measure at least 4.5:1 on all three light backgrounds. Keep `@source not "../../docs/superpowers"`, because Tailwind otherwise scans the plans and can break the build | 7 |
| `src/proxy.ts` | `src/proxy.ts` | Keep `buildCsp`, the per-request nonce and the `matcher`. Remove its four local imports and all host handling, so the policy has `connect-src 'self'` and `frame-src 'none'`; drop `worker-src`, `data:` and `blob:`. Keep `style-src-attr 'unsafe-inline'`, which Radix needs for positioning. Write a new test, because the cockpit's tests its host lists | 7 |
| `src/app/layout.tsx` | `src/app/layout.tsx` | Only the reading of `x-nonce` through `headers()`. This also makes every page render per request, which the nonce needs | 7 |
| `src/app/csp-nonce.ts` | `src/lib/csp-nonce.ts` | Only `readCspNonce`. It must read the `.nonce` property, never the attribute, which browsers empty | 7 |
| `next.config.ts` | `next.config.ts` | Take the security headers and `poweredByHeader: false`; deny the microphone too; drop the environment switches | 7 |
| `playwright.config.ts` | `playwright.config.ts` | Only the use of `localhost` instead of `127.0.0.1` | 7 |
| `src/app/empty-state.tsx` | `src/components/empty-state.tsx` | Use the shadcn/ui button | 7 |
| `e2e/a11y.spec.ts` | `tests/e2e/a11y.spec.ts` | Only the approach: axe, WCAG A and AA, fail on serious or critical findings | 7 to 9 |
| `src/app/filename-stem.ts` | `src/lib/filename-stem.ts` | `filenameStem` with `capStem` and its constants. Keep the order of the replacements. Write a new test, because the cockpit has no dedicated one | 10 |

Not reused, because it does not fit:

- **Buttons, dialogs, form fields and tables:** they would duplicate shadcn/ui, and most depend on the cockpit's translation and theming code.
- **PDF export:** it prints through the browser, while this app creates files on the server.
- **Markdown and HTML cleaning:** hand-written for chat and rich text; react-markdown with rehype-sanitize is smaller for this purpose.
- **Storage, history and undo:** built for data kept in the browser, without server-side users or permissions.
- **Log redaction:** it looks for known secret patterns, so it would miss card text and password hashes in database errors. This app logs no error messages at all (Task 7).
- **Version, release-note and documentation checks:** not needed until the app has numbered releases.

Only if the project is hosted on GitHub, which is not decided: `.github/dependabot.yml` and `.github/workflows/security.yml`, without the cockpit's desktop entry.

## Review Focus

1. **Two people edit the same draft:** the later save is refused and the typed text is kept (Tasks 4 and 8).
2. **Two approvers decide at once, or a button is double-clicked:** the first decision stands and the second is refused with no extra history entry (Task 5).
3. **A card changes while an approver has it open:** approving the outdated page is refused (Task 5).
4. **A server action is called directly, bypassing the page:** permission is still enforced (Tasks 7 and 8).
5. **Card text contains scripts or `javascript:` links:** they are removed when displayed (Task 8).
6. **Card text has umlauts, Greek, CJK or emoji:** PDF export succeeds; glyphs missing from the font may show as placeholders (Task 10).

## File Structure

```
src/domain/        errors.ts, card.ts, lifecycle.ts
src/db/            schema.ts, auth-schema.ts, client.ts
src/services/      history.ts, users.ts, registry.ts, workflow.ts, queries.ts
src/exports/       data.ts, markdown.ts, json.ts, pdf.ts, cyclonedx.ts, spdx.ts, evidence.ts
src/anchors/       rfc3161.ts, opentimestamps.ts
src/lib/           env.ts, auth.ts, auth-client.ts, actor.ts, action-result.ts, dates.ts
src/app/           login/, account/, users/, models/, versions/, review/, page.tsx
src/app/api/auth/[...all]/route.ts
src/components/    ui/ (shadcn), app components
assets/            DejaVuSans.ttf and its licence
drizzle/           SQL migrations
scripts/           setup-db.sql, create-admin.ts
src/proxy.ts       security policy for each request
tests/unit/, tests/integration/, tests/e2e/
```

Shared types, used throughout:

```ts
type Actor = Readonly<{ id: string; role: Role }>;
type Db = NodePgDatabase<typeof schema>;   // from src/db/client.ts
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type DbOrTx = Db | Tx;
```

---

### Task 1: Project setup and domain rules

**Files:**
- Create: Next.js project files, `vitest.config.ts`, `src/domain/{errors,card,lifecycle}.ts`
- Test: `tests/unit/card.test.ts`, `tests/unit/lifecycle.test.ts`

**Interfaces:**
- Produces, in `errors.ts`: `AppError` and its subclasses `PermissionDenied`, `InvalidTransition`, `StaleEdit`, `NotFound`, `ValidationFailed` (with `fields: Readonly<Record<string, string>>`)
- Produces, in `card.ts`: `SECTIONS`, an ordered readonly array of `{ key, title }` with keys `purpose`, `outOfScope`, `trainingData`, `evaluation`, `limitations`, `risks`, `contacts`; `type Card = Readonly<Record<SectionKey, string>>`; `emptyCard: Card`; `missingSections(card: Card): SectionKey[]`
- Produces, in `lifecycle.ts`:
  - const arrays and union types `StoredStatus`, `Status` (adds `expired`), `Risk`, `Origin`, `Role`, `Action` (`submit`, `withdraw`, `approve`, `reject`, `reopen`, `retire`), and `Actor`
  - `type VersionFacts = Readonly<{ status: StoredStatus; ownerId: string; submitterId: string | null; editorIds: ReadonlySet<string> }>`
  - `check(action: Action, actor: Actor, v: VersionFacts): StoredStatus`, which returns the new status or throws
  - `can(action: Action, actor: Actor, v: VersionFacts): boolean`
  - `canManage(actor: Actor, ownerId: string): boolean`
  - `effectiveStatus(status: StoredStatus, expiresOn: string | null, today: string): Status`

- [ ] **Step 1:** Run `git init`. Scaffold with `pnpm create next-app` in a temporary sibling folder (App Router, TypeScript, Tailwind, ESLint, `src/`, alias `@/*`, `--disable-git`), then move the files here so that `docs/` is kept. Delete the generated `AGENTS.md` and `CLAUDE.md`; Task 15 writes the latter. Add Vitest with `@vitest/coverage-v8`. Scripts: `test:unit`, `test:int`, `test:e2e`, `typecheck` (`tsc --noEmit`), `lint`, and `check`, which runs lint, typecheck, unit and integration tests at the same time and fails if any of them fails. Adapt `eslint.config.mjs` and the test clock as listed under Reuse. All timestamps come from the app's clock, not the database's `now()`, so that the shifted clock applies everywhere. `pnpm build` must exit 0.
- [ ] **Step 2: Write the failing tests**

```ts
const full = Object.fromEntries(SECTIONS.map(s => [s.key, "text"])) as Card;
test("complete card has no missing sections", () => expect(missingSections(full)).toEqual([]));
test("whitespace-only section is missing", () =>
  expect(missingSections({ ...full, risks: " \n" })).toEqual(["risks"]));

const owner = { id: "o", role: "model_owner" } as const, approver = { id: "a", role: "approver" } as const;
const admin = { id: "x", role: "admin" } as const, viewer = { id: "v", role: "viewer" } as const;
const facts = (status: StoredStatus, over: Partial<VersionFacts> = {}): VersionFacts =>
  ({ status, ownerId: "o", submitterId: "o", editorIds: new Set(["o"]), ...over });

const allowed = [
  ["draft", "submit", owner, "in_review"], ["draft", "submit", admin, "in_review"],
  ["in_review", "withdraw", owner, "draft"], ["in_review", "withdraw", admin, "draft"],
  ["in_review", "approve", approver, "approved"], ["in_review", "reject", approver, "rejected"],
  ["rejected", "reopen", owner, "draft"], ["rejected", "reopen", admin, "draft"],
  ["approved", "retire", owner, "retired"], ["approved", "retire", approver, "retired"],
  ["approved", "retire", admin, "retired"],
] as const;
test.each(allowed)("%s + %s", (from, action, actor, to) =>
  expect(check(action, actor, facts(from))).toBe(to));

test("every other status and action pair is invalid", () => {
  const ok = new Set(allowed.map(([s, a]) => `${s}:${a}`));
  for (const s of STORED_STATUSES) for (const a of ACTIONS)
    if (!ok.has(`${s}:${a}`)) expect(() => check(a, admin, facts(s))).toThrow(InvalidTransition);
});

test.each([
  [owner, {}], [admin, {}], [viewer, {}],
  [approver, { ownerId: "a" }], [approver, { submitterId: "a" }],
  [approver, { editorIds: new Set(["o", "a"]) }],
])("ineligible people cannot decide", (actor, over) => {
  for (const a of ["approve", "reject"] as const)
    expect(() => check(a, actor, facts("in_review", over))).toThrow(PermissionDenied);
});

test("approval is valid through its expiry date", () => {
  expect(effectiveStatus("approved", "2027-06-01", "2027-06-01")).toBe("approved");
  expect(effectiveStatus("approved", "2027-06-01", "2027-06-02")).toBe("expired");
  expect(effectiveStatus("retired", "2027-06-01", "2027-06-02")).toBe("retired");
});
```

Also add: a model owner cannot submit another owner's model (`PermissionDenied`).

- [ ] **Step 3:** Run `pnpm test:unit`; expect failures because the modules do not exist.
- [ ] **Step 4:** Implement. `check` tests the status first, then the permission. `canManage` is true for admins, and for `model_owner` users who own the model.
- [ ] **Step 5:** Run `pnpm test:unit`, `pnpm lint` and `pnpm typecheck`; expect all to pass.
- [ ] **Step 6:** Commit everything, including `docs/`: `feat: add project setup and domain rules`.

### Task 2: Database, rights and append-only history

**Files:**
- Create: `scripts/setup-db.sql`, `.env.example`, `drizzle.config.ts`, `src/lib/env.ts`, `src/db/{schema,auth-schema,client}.ts`, `drizzle/*.sql`, `tests/integration/setup.ts`
- Test: `tests/unit/env.test.ts`, `tests/integration/schema.test.ts`

**Interfaces:**
- Produces: `env`, validated by Zod when first used; `createDb(url: string): { db: Db; pool: Pool }`; `getDb(): Db`
- Produces, in `auth-schema.ts`: Better Auth's `user`, `session`, `account`, `verification` and `rateLimit` tables. `user` also has `role`, `isActive` (default true) and `failedPasswordChecks` (default 0).
- Produces, in `schema.ts` (all with `id` as a UUID):

| Table | Columns |
|---|---|
| `models` | `name` (unique ignoring case), `ownerId`, `origin`, `provider` (nullable) |
| `modelVersions` | `modelId`, `label` (unique per model), `risk`, `status`, the seven card columns, `revision` (starts at 1), `submitterId`, `approverId`, `approvedAt`, `expiresOn`, `conditions`, `createdAt` |
| `historyEntries` | `seq` (`bigint GENERATED ALWAYS AS IDENTITY`; defines the order, because two entries can share a timestamp), `modelId`, `versionId`, `subjectUserId` (all nullable; a check requires a model or a subject user), `actorId` (nullable, for the command line), `action`, `at`, `reason`, `conditions`, `snapshot` (JSONB) |

- A check constraint requires `expiresOn`, `approverId` and `approvedAt` whenever `status` is `approved`.
- Produces test helpers: `db`, `ownerDb`, `makeUser(role: Role): Promise<Actor>`

- [ ] **Step 1:** Write `scripts/setup-db.sql`. It creates the login roles `modelcard_owner` (with `CREATEDB`, for test databases) and `modelcard_app`, sets both passwords with psql's hidden `\password` prompt, and creates the database `modelcard` owned by `modelcard_owner`.
- [ ] **Step 2: Stop for the user.** Ask them to run `psql -U postgres -f scripts/setup-db.sql` in their own terminal and fill in `.env` from `.env.example`. Do not ask for the passwords. Continue once both database URLs connect.
- [ ] **Step 3: Write the failing tests**

| Test | Assertion |
|---|---|
| `app account cannot change history` | `UPDATE`, `DELETE` and `TRUNCATE` through `db` fail with `permission denied` |
| `triggers protect history from the owner account` | the same three through `ownerDb` fail with `history is append-only` |
| `status, risk, origin and role are constrained` | an unknown value for each is refused by the database |
| `approved needs its details` | `approved` without expiry, approver or approval time is refused by the database |
| `history needs a subject` | an entry without model or subject user is refused |
| `environment rejects a short secret` | the error names `BETTER_AUTH_SECRET` and does not contain its value |

- [ ] **Step 4:** Run `pnpm test:unit` and `pnpm test:int` at the same time; expect failures.
- [ ] **Step 5:** Implement the schema and generate the migration. Add a custom SQL migration with the triggers and these rights for `modelcard_app`: read, insert, update and delete on the auth tables; read, insert and update on `models` and `modelVersions`; read and insert on `historyEntries`. Vitest's `globalSetup` creates and migrates `modelcard_test_1` to `modelcard_test_4` at the same time. A setup file points both database URLs to the database numbered `VITEST_POOL_ID` before any app module loads. Between tests, the owner account empties all tables in one transaction that disables the history triggers and enables them again. Databases are never dropped while tests run, so the app's shared connection pool stays valid.
- [ ] **Step 6:** Re-run; expect all to pass. Run `pnpm drizzle-kit check`; expect no problems.
- [ ] **Step 7:** Commit: `feat: add database schema with append-only history`.

### Task 3: Login, accounts and first admin

**Files:**
- Create: `src/lib/{auth,auth-client,actor}.ts`, `src/app/api/auth/[...all]/route.ts`, `src/services/{history,users}.ts`, `scripts/create-admin.ts`
- Test: `tests/integration/auth.test.ts`, `tests/integration/users.test.ts`

**Interfaces:**
- Produces:
  - `record(tx: Tx, entry: NewHistoryEntry): Promise<void>` in `history.ts`
  - `createUser(db: Db, actor: Actor | null, input: { email; name; password; role }): Promise<string>`, which returns the id; `null` is reserved for the command line
  - `updateUser(db: Db, actor: Actor, userId: string, input: { role: Role; isActive: boolean }): Promise<void>`
  - `setPassword(db: Db, actor: Actor, userId: string, password: string): Promise<void>`
  - `changeOwnPassword(db: Db, actor: Actor, currentPassword: string, newPassword: string): Promise<void>`
  - `listUsers(db: Db, actor: Actor): Promise<UserRow[]>`
  - `getActor(headers: Headers): Promise<Actor | null>`; `requireActor(): Promise<Actor>`, which redirects to `/login`
  - `pnpm create-admin`

- [ ] **Step 1: Write the failing tests.** Auth tests send real `Request` objects to the route handler.

| Test | Assertion |
|---|---|
| `created user can sign in` | an account made by `createUser` gets a session cookie that is `HttpOnly` and `SameSite=Lax` |
| `only two auth endpoints are reachable` | `/sign-up/email`, `/update-user`, `/change-password`, `/admin/impersonate-user` and `/list-sessions` return 404; `/sign-in/email` and `/sign-out` do not |
| `sign-in is rate limited` | the 11th attempt from one address within 60 seconds returns 429 |
| `rate limit sees through the proxy` | with `TRUSTED_PROXIES` set and the proxy appending to `X-Forwarded-For`, two clients are counted separately, and a client cannot escape its limit by sending its own header |
| `inactive user cannot sign in` | no session is created |
| `deactivation ends access for good` | `getActor` returns `null` for an existing cookie, also after the user is reactivated |
| `role change applies immediately` | `getActor` returns the new role for an existing cookie |
| `password reset ends sessions` | the old cookie and the old password both fail |
| `own password change` | needs the current password, ends all of the user's sessions, and only the new password works |
| `wrong current passwords are limited` | the 5th in a row ends the user's sessions |
| `only admins manage accounts` | the other three roles get `PermissionDenied` from all four account functions |
| `last active admin is protected` | demoting or deactivating them throws `ValidationFailed`, including when two admins demote each other at once |
| `short password and duplicate email are refused` | 11 characters gives key `password`; `Ana@x.test` after `ana@x.test` gives key `email` |
| `account changes are in history without passwords` | create, update, reset and own password change each add one entry with `subjectUserId`; no entry contains the password |

- [ ] **Step 2:** Run `pnpm test:int`; expect failures.
- [ ] **Step 3:** Implement. Configure Better Auth with the Drizzle adapter, `emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12 }`, sessions of 12 hours without refresh, no cookie cache, `nextCookies()` last, and rate limiting that is always enabled with database storage and a rule of 10 per 60 seconds for `/sign-in/email`. Declare `role` and `isActive` as additional fields with `input: false`. A `session.create.before` hook refuses inactive users. **Do not add the admin plugin.** The route handler passes on only the two allowed paths. Pass `TRUSTED_PROXIES` to `advanced.ipAddress.trustedProxies`. Deactivation, `setPassword` and `changeOwnPassword` delete the user's sessions in the same transaction. The failed-check count is saved even though the call is refused, and it returns to 0 on success or when sessions are ended. `createUser` hashes with Better Auth's own hasher (`(await auth.$context).password`) and inserts the user, credential account and history entry in one transaction. For the last-admin check, select the active admins with `FOR UPDATE` in `id` order and count the returned rows in code.
- [ ] **Step 4:** `scripts/create-admin.ts` prompts for email, name and a hidden password entered twice, and never takes the password as an argument. Run it once against the development database and confirm that the admin exists.
- [ ] **Step 5:** Run `pnpm test:int`; expect all to pass.
- [ ] **Step 6:** Commit: `feat: add login, accounts and create-admin command`.

### Task 4: Models, versions and card editing

**Files:**
- Create: `src/services/registry.ts`
- Test: `tests/integration/registry.test.ts`

**Interfaces:**
- Consumes: `check`, `canManage`, `record`
- Produces:
  - `createModel(db: Db, actor: Actor, input: { name; origin; provider: string | null; ownerId; label; risk }): Promise<{ modelId: string; versionId: string }>`
  - `createVersion(db: Db, actor: Actor, modelId: string, label: string): Promise<string>`
  - `saveCard(db: Db, actor: Actor, versionId: string, input: { card: Card; risk: Risk; expectedRevision: number }): Promise<void>`
  - `getVersion(db: DbOrTx, versionId: string): Promise<VersionDetail>`, which includes `revision`, the model, owner name, approver name and `card`, or throws `NotFound`
  - `factsOf(db: DbOrTx, versionId: string): Promise<VersionFacts>`
- Produces test helper: `makeDraft(owner: Actor): Promise<string>`, with a complete card

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `owner creates model with first draft` | status `draft`, revision 1, one `create` entry |
| `viewer and approver cannot create` | `PermissionDenied` |
| `model owner cannot create for someone else` | `PermissionDenied`; an admin succeeds |
| `owner must be an active model owner or admin` | a viewer gives key `ownerId` |
| `third-party model needs a provider` | key `provider` |
| `duplicate names and labels are refused` | keys `name` (ignoring case) and `label` |
| `new version copies the latest card and risk` | both equal; status `draft`; no approver, expiry or conditions |
| `only drafts can be edited` | the other four statuses throw `InvalidTransition` |
| `only the owner or an admin edits` | another model owner gets `PermissionDenied` |
| `stale save is refused` | the second save with revision 1 throws `StaleEdit`; the first text remains |
| `editors come from history` | after an admin edits, `editorIds` contains them |
| `malformed id is not found` | `getVersion(db, "abc")` throws `NotFound` |

- [ ] **Step 2:** Run `pnpm test:int`; expect failures.
- [ ] **Step 3:** Implement. `saveCard` updates only where id, revision and `draft` status all match. `editorIds` are the actors of that version's `create` and `edit` entries.
- [ ] **Step 4:** Re-run; expect all to pass.
- [ ] **Step 5:** Commit: `feat: add models, versions and card editing`.

### Task 5: Review workflow

**Files:**
- Create: `src/services/workflow.ts`
- Test: `tests/integration/workflow.test.ts`

**Interfaces:**
- Consumes: `check`, `missingSections`, `getVersion`, `factsOf`, `record`
- Produces, each `(db: Db, actor: Actor, versionId: string, ...) => Promise<void>`: `withdraw`, `reopen`; `submit` with `{ expectedRevision: number }`; `retire` with `{ reason: string }`; `reject` with `{ reason: string; expectedRevision: number }`; `approve` with `{ expiresOn: string; conditions: string | null; today: string; expectedRevision: number }`. `expectedRevision` is the revision shown on the page the person acted on

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `incomplete card cannot be submitted` | `fields` names exactly the empty sections; status stays `draft` |
| `submit records submitter and snapshot` | the snapshot equals the card plus `risk` |
| `approve records the decision` | approver, time, expiry and conditions stored; history has a snapshot |
| `expiry must be a real future date` | `today` and `2027-02-30` give key `expiresOn`; the next day succeeds |
| `reject and retire need a reason` | `" "` gives key `reason` |
| `editor who became approver cannot approve` | `PermissionDenied` |
| `outdated page cannot decide` | after withdraw, edit and resubmit, approve and reject with the old revision throw `StaleEdit`; the status stays `in_review` and history has no decision |
| `outdated page cannot submit` | submit with the old revision throws `StaleEdit` |
| `simultaneous decisions` | `Promise.allSettled` of approve and reject by two approvers: one succeeds, one throws `InvalidTransition`, and one decision is in history |
| `reject, reopen, resubmit, approve` | ends `approved`; history actions are in order |
| `older version stays approved` | both versions are `approved` |
| `expired version can be retired` | ends `retired` |
| `refused action writes no history` | the entry count is unchanged |

- [ ] **Step 2:** Run `pnpm test:int`; expect failures.
- [ ] **Step 3:** Implement through one private helper that locks the version row with `FOR UPDATE` first. Only then does it read the facts and card, through the same `tx`. It calls `check`, compares the revision, updates the row and records history in that transaction.
- [ ] **Step 4:** Re-run; expect all to pass.
- [ ] **Step 5:** Commit: `feat: add review workflow`.

### Task 6: Search, review queue and history queries

**Files:**
- Create: `src/services/queries.ts`
- Test: `tests/integration/queries.test.ts`

**Interfaces:**
- Produces:
  - `type RegistryFilter = Readonly<{ text: string; status: Status | "all"; risk: Risk | null; origin: Origin | null; page: number }>`; `defaultFilter` has status `approved` and page 1
  - `type RegistryRow = Readonly<{ modelId; versionId; name; label; ownerName; provider; risk; origin; status: Status; expiresOn; conditions }>`
  - `search(db: Db, filter: RegistryFilter, today: string): Promise<{ rows: RegistryRow[]; total: number }>`; `PAGE_SIZE = 50`
  - `reviewQueue(db: Db, actor: Actor): Promise<(RegistryRow & { canDecide: boolean })[]>`, for approvers and admins
  - `getModel(db: Db, modelId: string, today: string): Promise<ModelDetail>`, with the model, its owner's name and its versions as `RegistryRow`s, newest first; throws `NotFound`
  - `versionHistory(db: Db, versionId: string)` and `accountHistory(db: Db, actor: Actor)`, by `seq`, newest first

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `default shows only currently approved` | with one version per status plus one expired, only the approved one is returned |
| `expired filter` | only the expired version, with status `expired` |
| `all returns everything` | every version |
| `text matches name, owner and provider` | one case each, ignoring case |
| `wildcards are literal` | `%` finds only a model with `%` in its name |
| `risk and origin combine` | only rows matching both |
| `paging` | 51 rows: 50 on page 1, 1 on page 2, total 51 |
| `queue is oldest first and marks own work` | ordered by latest submission; `canDecide` is false for ineligible approvers |
| `model lists its versions` | newest first, with conditions, and an expired one has status `expired` |
| `history order is stable` | entries with the same timestamp come back in the order they were written |
| `restricted queries check roles` | a viewer gets `PermissionDenied` from `reviewQueue`; a non-admin from `accountHistory` |

- [ ] **Step 2:** Run `pnpm test:int`; expect failures.
- [ ] **Step 3:** Implement. Filter expiry in SQL so that totals and paging are correct, and avoid a query per row.
- [ ] **Step 4:** Re-run; expect all to pass.
- [ ] **Step 5:** Commit: `feat: add registry search and review queue`.

### Task 7: App shell, login and account pages

**Files:**
- Create: `src/lib/action-result.ts`, `src/app/layout.tsx`, `src/components/app-nav.tsx`, `src/app/{login,account,users}/`, `src/app/{error,not-found}.tsx`, `playwright.config.ts`, `tests/e2e/helpers.ts`
- Create, adapted from the cockpit: `src/proxy.ts`, `src/components/empty-state.tsx`, `src/app/globals.css`
- Modify: `next.config.ts`
- Test: `tests/unit/{action-result,guards,proxy}.test.ts`, `tests/e2e/accounts.spec.ts`, `tests/e2e/a11y.spec.ts`

**Interfaces:**
- Produces server actions, all returning `ActionResult`: `createUserAction`, `updateUserAction`, `setPasswordAction`, `changeOwnPasswordAction`
- Produces: `type ActionResult = { ok: true } | { ok: false; message: string; fields?: Record<string, string> }`; `runAction(fn: () => Promise<void>): Promise<ActionResult>`, which turns `AppError`s into results, lets Next.js redirects through, and logs anything else while returning `Something went wrong. Please try again.`; `logError(error: unknown): void`, which logs only the error name, the PostgreSQL code and constraint, and the stack frames without the message, because Drizzle puts query values into its messages
- Produces e2e helpers: a saved session per role, created once by a Playwright setup project and reused through `storageState`; `signIn(page: Page, email: string, password: string): Promise<void>` for tests about login itself; `seedVersion(over: Partial<SeedVersion>): Promise<string>`, which writes through the owner account and can create expired approvals; `expectAccessible(page: Page): Promise<void>`; and a `test` fixture that fails on any browser console error or `securitypolicyviolation` event unless the test allows it

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| unit: `unexpected errors are hidden` | the result does not contain the original error text |
| unit: `logs contain no data` | for a failed Drizzle query with a password hash and card text as values, neither is in the log, including through `cause` |
| unit: `every entry point checks the user` | every `page.tsx` except login, every exported server action and every route handler except auth calls `requireActor` |
| e2e: `anonymous visitor goes to login` | `/users` ends at `/login` |
| e2e: `login errors are generic` | unknown email and wrong password both show `Email or password is incorrect.` |
| e2e: `admin manages accounts` | creates a user, changes the role and deactivates them; all three appear in account history |
| e2e: `other roles cannot open users` | the not-found page is shown and there is no Users link |
| e2e: `user changes password` | the new password works and the old one does not |
| unit: `policy names no external host` | the production CSP contains no `http:` or `https:` source and no `'unsafe-eval'` |
| e2e: `security headers` | `nosniff`, no `X-Powered-By`, and a CSP with a nonce that differs between two requests, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'` and `form-action 'self'` |
| e2e: `dialogs work under the strict policy` | opening a dialog and a select on `/users` causes no `securitypolicyviolation`, and the page behind does not scroll |
| e2e: `pages are accessible` | login, account and users pass `expectAccessible` |

- [ ] **Step 2:** Run `pnpm test:unit` and `pnpm test:e2e` at the same time; expect failures.
- [ ] **Step 3:** Run `pnpm dlx shadcn init` and add `button`, `input`, `textarea`, `select`, `table`, `badge`, `dialog`, `alert`, `card` and `label`. Implement the pages. The login form must use `authClient.signIn.email`, because server-side `auth.api` calls skip the rate limit. Apply the reuse table. Use the Radix version of shadcn/ui. Its dialogs and selects add a `<style>` element through the `get-nonce` package, so call `setNonce(readCspNonce())` from `get-nonce` once in a client component in the root layout, before any dialog can open. Never loosen the policy instead. The first version has light mode only. Also pass the nonce to the `nonce` property of `Select.Viewport`, because Radix's select does not use `get-nonce`. Add `get-nonce` as a direct dependency and check with `pnpm why get-nonce` that only one version is installed. Replace the generated `src/app/page.tsx` with a protected placeholder until Task 9. Playwright runs against a production build with its own database, `modelcard_e2e`, which its global setup creates, migrates and fills with one user per role. The login limit stays on. Tests that change passwords or deactivate users create their own users.
- [ ] **Step 4:** Re-run; expect all to pass.
- [ ] **Step 5:** Commit: `feat: add app shell, login and account pages`.

### Task 8: Model and card pages

**Files:**
- Create: `src/components/{markdown,status-badge,card-form,workflow-buttons}.tsx`, `src/app/models/{new,[id]}/`, `src/app/versions/[id]/` with `page.tsx`, `edit/`, `history/` and `actions.ts`
- Test: `tests/unit/markdown.test.tsx`, `tests/integration/version-actions.test.ts`, `tests/e2e/versions.spec.ts`

**Interfaces:**
- Consumes: `getModel`, `getVersion`, `versionHistory`
- Produces: `<Markdown text={string} />`; server actions `createModelAction`, `createVersionAction`, `saveCardAction` and `transitionAction`, all returning `ActionResult`. The create actions redirect to the new version. `transitionAction` sends the revision the page was rendered with

- [ ] **Step 1: Write the failing tests**

```tsx
test.each(["<script>alert(1)</script>", "[x](javascript:alert(1))", '<img src=x onerror="alert(1)">', "![x](https://x.test/a.png)"])(
  "dangerous or remote content is removed: %s", bad => {
    const html = renderToStaticMarkup(<Markdown text={bad} />).toLowerCase();
    for (const s of ["<script", 'href="javascript', "<img"]) expect(html).not.toContain(s);
  });
```

| Test | Assertion |
|---|---|
| integration: `direct action calls are checked` | `transitionAction` with `approve`, called as the owner, returns `ok: false` and the status is unchanged |
| integration: `action input is validated` | an unknown action, status or risk returns `ok: false` |
| e2e: `create a model and a second version` | both open as drafts, and the second has the first one's text |
| e2e: `model page lists versions` | each shows its status and conditions, including an expired one |
| e2e: `outdated approval is refused` | after a resubmission in another session, Approve on the old page shows an error asking the approver to reload |
| e2e: `approved card shows status, conditions and expiry` | all three are visible |
| e2e: `expired card warns` | shows `Do not use: approval has expired` |
| e2e: `buttons match permissions` | for a version in review, the owner sees Withdraw but not Approve; an eligible approver sees the reverse |
| e2e: `incomplete submit lists sections` | the missing titles are named |
| e2e: `stale save keeps typed text` | with two tabs open, the second save shows an error and keeps its text |
| e2e: `history shows a rejection` | person, action and reason are visible |
| e2e: `pages are accessible` | card, edit form, history and an open approval dialog pass `expectAccessible` |

- [ ] **Step 2:** Run the three test scripts at the same time; expect the new tests to fail.
- [ ] **Step 3:** Implement. Use react-markdown with remark-gfm and rehype-sanitize, without raw HTML and with images disallowed. Validate action input with Zod. Pages decide which buttons to show with `can(...)`. Approve, reject and retire open a dialog for their details.
- [ ] **Step 4:** Re-run; expect all to pass.
- [ ] **Step 5:** Commit: `feat: add model and card pages`.

### Task 9: Registry and review queue pages

**Files:**
- Create: `src/app/page.tsx`, `src/app/review/page.tsx`, `src/components/{registry-table,registry-filters}.tsx`, `src/lib/registry-params.ts`
- Test: `tests/unit/registry-params.test.ts`, `tests/e2e/registry.spec.ts`

**Interfaces:**
- Consumes: `search`, `reviewQueue`
- Produces: `parseRegistryParams(params: Record<string, string | string[] | undefined>): RegistryFilter`

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| unit: `invalid parameters fall back to defaults` | `status=nonsense&page=-1` equals `defaultFilter` |
| e2e: `home lists only approved` | the draft and expired models are absent |
| e2e: `conditions are visible in the list` | `internal data only` is in the row |
| e2e: `filters survive reload` | they are stored in the URL and stay selected |
| e2e: `empty result` | `No models match these filters.` |
| e2e: `queue marks own work` | `You cannot review this version` |
| e2e: `viewer has no review queue` | no link, and `/review` shows the not-found page |
| e2e: `pages are accessible` | registry with every status shown, and the review queue, pass `expectAccessible` |

- [ ] **Step 2:** Run the unit and e2e tests at the same time; expect failures.
- [ ] **Step 3:** Implement. Columns: Model, Version, Owner, Origin, Risk, Status, Conditions, Review due.
- [ ] **Step 4:** Re-run; expect all to pass.
- [ ] **Step 5:** Commit: `feat: add registry and review queue pages`.

### Task 10: Exports

**Files:**
- Create: `src/lib/filename-stem.ts` (adapted from the cockpit), `src/exports/{data,markdown,json,pdf}.ts`, `assets/DejaVuSans.ttf` and its licence, `src/app/versions/[id]/export/[format]/route.ts`
- Modify: `next.config.ts`, `src/app/versions/[id]/page.tsx`
- Test: `tests/unit/filename-stem.test.ts`, `tests/unit/exports.test.ts`, `tests/integration/export-route.test.ts`

**Interfaces:**
- Consumes: `VersionDetail`, `effectiveStatus`
- Produces: `exportData(v: VersionDetail, today: string): ExportData`; `toMarkdown(d: ExportData): string`; `toJson(d: ExportData): string`; `toPdf(d: ExportData): Promise<Buffer>`; `GET /versions/{id}/export/{md|json|pdf}`

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `file names are safe` | `filenameStem`: umlauts are kept, a tab becomes `-`, `../x` cannot leave the folder, an emoji at the 80-character limit is not split, and empty input gives the fallback |
| `text exports include the approval` | Markdown and JSON contain status, conditions, approver and expiry |
| `JSON keeps card text unchanged` | parsed card equals the input |
| `expired version exports as expired` | status is `expired` |
| `PDF handles all scripts` | `Größe Ελλάδα 模型 🚀` gives a buffer starting with `%PDF-` |
| `long card spans pages` | a 20,000-character section succeeds |
| `download headers are safe` | for a model named `Größe "A"/B`, the content type is correct, `filename` is plain ASCII without quotes or slashes, and `filename*` keeps `größe-a-b` |
| `unknown format and anonymous access` | `exe` returns 404; without a session there is no file |

- [ ] **Step 2:** Run the unit and integration tests at the same time; expect failures.
- [ ] **Step 3:** Implement. Take the font from the official DejaVu Fonts release. Add `pdfkit` to `serverExternalPackages` and include the font in `outputFileTracingIncludes`. The PDF prints section text as written, without rendering Markdown.
- [ ] **Step 4:** Re-run; expect all to pass. Download one PDF from a production build and check that it is readable.
- [ ] **Step 5:** Commit: `feat: add Markdown, JSON and PDF exports`.

### Task 11: AI-BOM details and exports

Added on 2026-12-24 at the user's request.

**Files:**
- Create: `src/domain/details.ts`, `src/exports/{cyclonedx,spdx}.ts`, a migration, `tests/schemas/` with the official schemas and their source addresses
- Modify: `src/db/schema.ts`, `src/services/registry.ts`, `src/components/card-form.tsx`, the version page and history page, the export route
- Test: `tests/unit/details.test.ts`, `tests/unit/bom.test.ts`, additions to `registry.test.ts`, `versions.spec.ts` and `export-route.test.ts`

**Interfaces:**
- Produces: `type Details = Readonly<{ license; baseModel; datasets; downloadUrl; sha256; logLocation: string; logRetentionMonths: number | null }>` (empty text means not given); `emptyDetails`; `parseDatasets(text: string): readonly Readonly<{ name: string; url: string | null }>[]`
- `saveCard` input and `VersionDetail` gain `details`; `CardSnapshot` gains the same fields
- Produces: `toCycloneDx(d: ExportData): string`, `toSpdx(d: ExportData): string`; export formats `cyclonedx` and `spdx`

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `datasets are read line by line` | `Mail 2025 https://x.test/d` gives name and address; a line without an address gives `url: null`; blank lines are ignored |
| `details are checked` | a download address other than `http(s)`, a hash that is not 64 hex digits, and a retention below 1 are refused with their field names; everything may be empty |
| `details are copied and in the snapshot` | a new version has them; the submit entry contains them |
| `both exports are valid` | an empty, a full, an expired and a third-party version pass the official schema in both formats |
| `exports contain the details` | licence, base model, datasets, hash, conditions, status and expiry can be found in both |
| `form saves details` | the values appear on the card page, which passes `expectAccessible` |

- [ ] **Step 2:** Run the tests; expect failures. **Step 3:** Implement. **Step 4:** Re-run; expect all to pass.
- [ ] **Step 5:** Commit: `feat: add CycloneDX and SPDX exports`.

### Task 12: Hash chain

**Files:**
- Create: `src/domain/chain.ts`, `src/services/integrity.ts`, `scripts/verify-history.ts`, `src/app/(app)/integrity/page.tsx`, a migration
- Modify: `src/db/schema.ts`, `src/services/history.ts`, `src/services/workflow.ts`
- Test: `tests/unit/chain.test.ts`, `tests/integration/integrity.test.ts`, `tests/e2e/integrity.spec.ts`

**Interfaces:**
- `historyEntries` gains `prevHash` (unique) and `hash`. `seq` is no longer an identity column: `record` takes a transaction-level advisory lock, reads the last entry and uses the next number, so numbers have no gaps. `record` must be the last statement of its transaction, so that the lock is held briefly and cannot deadlock.
- Produces: `GENESIS_HASH`; `contentHash(content: EntryContent): string`, SHA-256 of canonical JSON (sorted keys, times as ISO text); `linkHash(prevHash: string, contentHash: string): string`; `type ChainLink = Readonly<{ seq: number; contentHash: string; prevHash: string; hash: string }>`; `findBreak(links: readonly ChainLink[], after: { seq: number; hash: string }): string | null`
- Produces: `verifyHistory(db: Db): Promise<{ entries: number; headHash: string; problems: readonly string[] }>`, which reads in batches; `pnpm verify-history`, which exits with 1 on problems
- The snapshot of an approval also contains `expiresOn`, because the approval date limit would otherwise not be protected.

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `hash does not depend on key order` | the same content with other key order gives the same hash; any changed value gives another |
| `chain is intact after normal use` | a full workflow and account changes give no problems and gapless numbers |
| `simultaneous entries form one chain` | 20 actions at once: no problems, 20 more entries |
| `tampering is found` | with triggers off, each of these as the owner account is reported: a changed reason, a changed snapshot, a deleted entry in the middle, two swapped entries |
| `state that does not match history is found` | a changed status, card, condition, approver or expiry date of a version is reported by its id |
| e2e: `integrity page` | shows the result to admins and approvers, not to viewers; passes `expectAccessible` |

- [ ] **Step 2:** Run; expect failures. **Step 3:** Implement. **Step 4:** Re-run; expect all to pass.
- [ ] **Step 5:** Commit: `feat: add hash chain over the history`.

### Task 13: Outside proofs

**Files:**
- Create: `src/anchors/{rfc3161,opentimestamps}.ts`, `src/services/anchors.ts`, `scripts/anchor-history.ts`, a migration with `history_anchors` (`seq`, `hash`, `method`, `provider`, `proof`, `createdAt`; read and insert only, same triggers as the history)
- Test: `tests/unit/{rfc3161,opentimestamps}.test.ts`, `tests/integration/anchors.test.ts`, with local test servers

**Interfaces:**
- Settings, all optional: `TIMESTAMP_URL` (RFC 3161 service), `BLOCKCHAIN_ANCHORING=opentimestamps`
- Produces: `requestTimestamp(url: string, hash: string): Promise<Buffer>` and `readTimestamp(token: Buffer, hash: string)`, which checks that the token is for this hash and correctly signed, and returns time and signer; `requestOts(hash: string, calendars): Promise<Buffer>`, `upgradeOts(proof: Buffer)` and `readOts(proof: Buffer, hash: string)`, which returns the pending calendars and Bitcoin block heights. Proofs are stored in the standard `.tsr` and `.ots` formats, so that other tools can check them.
- Produces: `anchorHead(db: Db, settings): Promise<...>`; `pnpm anchor-history`

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `nothing is sent by default` | without settings, no request is made and the command says so |
| `only the hash is sent` | the test server receives no other data from the registry |
| `timestamp is stored and readable` | time and signer are shown |
| `wrong or damaged timestamps are refused` | a token for another hash, with a changed byte or an error status is not stored |
| `one proof per state` | running twice without new history sends one request |
| `one failing service does not stop the other` | the other proof is stored, and the exit code is 1 |
| `blockchain proof is completed later` | a pending proof is upgraded on a later run and stored as a new row |
| `rewritten history is found` | a chain recalculated completely after an anchor is reported by `verifyHistory` |

- [ ] **Step 2:** Run; expect failures. **Step 3:** Implement. **Step 4:** Re-run; expect all to pass. Then try each real service once with a random hash.
- [ ] **Step 5:** Commit: `feat: add optional timestamps and blockchain anchoring`.

### Task 14: Signed evidence package and checking tool

**Files:**
- Create: `src/evidence/{format,check,signing}.ts`, `src/services/evidence.ts`, `src/domain/version-state.ts` (moved out of `integrity.ts`), `src/app/(app)/versions/[id]/evidence/route.ts` (`POST`), `scripts/create-signing-key.ts`, `tools/verify-evidence.ts`, built into the single file `dist/verify-evidence.mjs`
- Test: `tests/unit/evidence.test.ts`, `tests/integration/evidence.test.ts`

**Interfaces:**
- Setting, optional: `EVIDENCE_KEY_FILE`. Without it, the app offers no evidence packages.
- `pnpm create-signing-key` writes a new ECDSA P-256 key to that file, never overwrites one, and prints only the public key's fingerprint
- Produces: `createEvidence(db: Db, actor: Actor, versionId: string): Promise<EvidenceFile>`, which records `export_evidence` first; `checkEvidence(file: unknown, options: { fingerprint?: string }): Promise<readonly Finding[]>`
- The file is a DSSE envelope with an in-toto Statement v1. Subjects are the model file (if its hash is known) and the card.
- `node verify-evidence.mjs FILE [--key FINGERPRINT]` prints each check in plain words, and what it cannot prove; exit code 0 only if everything passed

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `real package passes` | signature, chain, history of the version and timestamps |
| `any change is found` | changed condition, reason, name, chain link or signature each fail |
| `re-signed package needs the right key` | a package changed and signed with another key fails with `--key`; without `--key`, the tool says that the key was not checked |
| `nothing about others is included` | names, ids and texts of other models and accounts are absent |
| `download is in the history` | who and when; also contained in the package itself |
| `no key, no package` | the button is absent and the route returns 404 |
| `tool runs alone` | the built file works in an empty folder without `node_modules` |

- [ ] **Step 2:** Run; expect failures. **Step 3:** Implement. **Step 4:** Re-run; expect all to pass.
- [ ] **Step 5:** Commit: `feat: add signed evidence packages and checking tool`.

### Task 16: Certificates for evidence packages (built after Task 15)

**Files:**
- Create: `src/evidence/certificate.ts` (reading and checking), `src/evidence/findings.ts` (moved out of `check.ts`), `tests/certificate-authority.ts`
- Modify: `src/evidence/{format,signing,check}.ts`, `src/anchors/rfc3161.ts` (timestamps for bytes), `src/lib/{env,evidence-key}.ts`, `src/services/evidence.ts`, the evidence route, `tools/verify-evidence.ts`, `README.md`, `.env.example`
- Test: `tests/integration/certificates.test.ts`, `tests/unit/evidence-key.test.ts`

**Interfaces:**
- Setting, optional: `EVIDENCE_CERTIFICATE_FILE`, a PEM file with the certificate for the signing key first, then any intermediate certificates
- Produces: `Signer = { key, certificates, timestamp: ((signature: Buffer) => Promise<Buffer>) | null }`, used by `createEvidence(db, actor, versionId, signer)`
- The signature in the envelope gets the optional fields `certificate`, `intermediates` and `timestamps` (type `tsp`), as in-toto's Witness writes them
- `node verify-evidence.mjs FILE --ca CA.pem --signer NAME` instead of, or together with, `--key`

- [x] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `certificate from the company CA identifies the signer` | passes with `--ca` and `--signer`, also through an intermediate CA |
| `wrong CA, wrong name or no certificate` | each fails; `--ca` without a name does not count as checked |
| `certificate of another key` | fails, even without `--ca` |
| `genuine certificate hidden among the intermediates` | fails |
| `issuer that is not a CA, or exceeds its path length` | fails |
| `expired certificate` | fails, unless a timestamp with an expected certificate shows that the signature is older |
| `timestamp of another signature` | fails |
| `timestamp service not reachable` | the package is still made, without a timestamp |
| `expired or wrong certificate in the app` | clear message, no package |

- [x] **Step 2:** Run; expect failures. **Step 3:** Implement. **Step 4:** Re-run; expect all to pass.
- [x] **Step 5:** Commit: `feat: support company certificates for evidence packages`.

### Task 15: Full journey and documentation

**Files:**
- Create: `tests/e2e/journey.spec.ts`, `README.md`, `CLAUDE.md`

- [ ] **Step 1: Write the journey test.** An admin creates an owner and an approver. The owner creates a model, fills in the card and submits it. The approver approves it with the condition `internal data only`. A viewer finds it on `/`, and the JSON export contains the condition. The history shows `create`, `edit`, `submit`, `approve` in order.
- [ ] **Step 2:** Run `pnpm check`, `pnpm test:e2e`, the coverage report, and the unit and integration tests with `VITEST_CLOCK_OFFSET_DAYS=400`; expect all to pass with at least 80% coverage. If the journey fails, fix the application rather than the test.
- [ ] **Step 3:** Write `README.md`: PostgreSQL setup, `.env`, migrations, first admin, running in development and production, HTTPS, the reverse proxy (it must set or append `X-Forwarded-For`, be listed in `TRUSTED_PROXIES`, and be the only way to reach the app, or the login limit can be bypassed), backups (including the signing key), scheduling the outside proofs, checking evidence, keeping records under the EU AI Act, Next.js security updates, and the known limits stated in the spec. In production, `modelcard_owner` should not have `CREATEDB`.
- [ ] **Step 4:** Write `CLAUDE.md` with the standard prefix from `/init`, the commands (including how to run a single test), the layering, and the rules that span several files: computed expiry, history in the same transaction, approver eligibility, `requireActor()` everywhere, and why the Better Auth admin plugin is not used.
- [ ] **Step 5:** Follow the README from an empty database in a real browser, and fix anything that differs.
- [ ] **Step 6:** Commit: `docs: add README, CLAUDE.md and full journey test`.
