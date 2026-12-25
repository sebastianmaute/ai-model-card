# Adapting

For developers who change the app for their organisation. Read [Architecture](architecture.md) first, and [Contributing](../CONTRIBUTING.md) for setup and tests.

## Before you start: what must not change

Existing history entries and evidence packages are checked with the current code. **If you change one of these after real use has begun, old entries are reported as tampered with:**

| Do not change | Where | Why |
|---|---|---|
| `contentOf` | `src/services/history.ts` | Decides which fields are hashed |
| `canonicalJson`, `linkHash` | `src/domain/chain.ts` | Calculate the hashes |
| `snapshotOf` | `src/services/snapshot.ts` | Is compared with the snapshots of past approvals |
| `componentListHash` | `src/domain/vulnerabilities/component.ts` | Protects approved component lists |
| `componentKey` | `src/domain/vulnerabilities/component.ts` | Is stored in findings and in old entries |
| Names of statuses, actions and roles | `src/domain/lifecycle.ts` | Are stored in old entries. You can change what people see in `src/lib/labels.ts` |
| `isSerious`, `stateOf`, the order of severities | `src/domain/vulnerabilities/finding.ts` | The status of every stored finding is calculated again |
| `nameOf` | `src/services/finding-rows.ts` | Old entries contain these names |
| `EVENT_FIELDS`, `ADDED_FIELDS` | `src/services/finding-integrity.ts` | Decide what is compared about answers |
| The form of settings | `src/services/settings.ts` | Old settings must stay readable |
| Fields of evidence packages | `src/evidence/format.ts` | Old packages must stay readable. For another form, raise the number in `PREDICATE_TYPE` and keep the old one readable |

You can add an optional field if it is **left out** while it is empty, so that old snapshots stay the same. Look at how `components` is handled in `snapshotOf`.

Do not weaken these either: nobody approves their own work, each change has its history entry in the same transaction, and what was not checked stays visible.

## Name and appearance

| What | Where |
|---|---|
| Name in the app | `src/app/layout.tsx`, `src/app/(app)/layout.tsx`, `src/app/login/page.tsx`, `src/components/app-nav.tsx` |
| Name in files | `src/exports/spdx.ts`, `src/components/certificate-form.tsx`, `src/app/(app)/settings/request/route.ts` |
| Colours | The variables at the top of `src/app/globals.css`. Tests check the contrast |
| Font of PDFs | `assets/`, `src/exports/pdf.ts` |
| Texts for statuses, roles and actions | `src/lib/labels.ts` |
| Notices about vulnerabilities | `src/lib/vulnerability-notice.ts` |

Do **not** rename `model-card-registry:…` in the exports or `urn:model-card-registry:evidence:v1`. Other programs recognise files by these names.

There is no translation system: other texts are in the pages and components, and error messages also in the services and `src/domain/errors.ts`.

## Add an export format

1. Write a test in `tests/unit`. If the format has an official schema, check against it, as the CycloneDX and SPDX tests do.
2. Write a function that turns `ExportData` into text or a `Buffer`, in a new file in `src/exports`.
3. Add it to `EXPORT_FORMATS` in `src/exports/formats.ts`. The menu and the address then exist.

Show `warningOf` clearly, so that nobody mistakes an expired version for an approved one. Do not leave out `noticesOf`.

## Add a source of vulnerabilities

For example a commercial database or the results of your scanner.

1. Implement `VulnerabilitySource` from `src/sources/source.ts`.
2. Add a value to `VULNERABILITY_SOURCE` in `src/lib/env.ts`, and choose the source in `scripts/check-vulnerabilities.ts`.
3. Change the texts that name OSV: `src/lib/vulnerability-notice.ts`, `src/components/component-form.tsx` and the documents.

The rules for `find`:

- Answer **every** lookup, or throw a `SourceError`. A partial answer would look like good news.
- Say `"unknown"` for what the source does not cover, and `"refused"` for a question that it does not accept.
- Send nothing but the fields of the `Lookup`.
- Put no contents into error messages, because they are printed.
- Tests must not contact the real service. `tests/osv-service.ts` shows how to stand in for it.

## Add an ecosystem

Such as Swift packages. All of these must know it:

| Where | What |
|---|---|
| `src/domain/vulnerabilities/ecosystems.ts` | Its name |
| `src/domain/vulnerabilities/lookup.ts` | How the source names it, and what counts as the same spelling |
| `src/domain/vulnerabilities/package-names.ts` | What a valid name looks like |
| `src/sbom/package-url.ts`, `src/sbom/repositories.ts` | How files write it, and where its public packages are |

The most dangerous mistake is a spelling that the source does not know, because it answers "nothing found". Test with a package that has a known vulnerability.

## Add a detail to the card

Easier than a new section, because details are optional.

1. Add it to `Details` in `src/domain/details.ts` and to `src/db/schema.ts`, then run `pnpm db:generate --name NAME`.
2. Add it to the input check and `detailsOf` in `src/services/registry.ts`.
3. Change `snapshotOf` so that the field is **missing while it is empty**. It copies all details with `...version.details`, so without this step the empty field gets into every snapshot, and all earlier approvals are reported as changed. Take it out first, and add it back only with a value:

   ```ts
   // src/db/schema.ts, in CardSnapshot: Omit<Details, "newDetail"> & { newDetail?: string } in place of Details
   const { newDetail, ...details } = version.details;
   return { ...version.card, ...details, ...(newDetail ? { newDetail } : {}), /* the rest as before */ };
   ```

   Never write `newDetail ?? ""` in `snapshotOf`: this puts the empty field back.

4. Add it to `src/lib/detail-rows.ts` and `src/components/details-fields.tsx`, and to the exports. TypeScript then names the places in the tests that need the field too.
5. Run `pnpm db:migrate`, then the tests. If one of them expects an empty `newDetail` in a snapshot, correct the test and never `snapshotOf`.
6. Test that an entry from before the change still passes `pnpm verify-history`.

A new **section** also changes `SECTIONS` in `src/domain/card.ts`. All sections are required and are part of every snapshot, so this is only simple before the first real approval.

## Change who may do what

| Right | Where |
|---|---|
| Submit, withdraw, approve, reject, reopen, retire | `RULES` in `src/domain/lifecycle.ts` |
| Create and edit models | `canManage` in the same file |
| Answer, confirm and add findings | `canAnswer`, `canConfirm`, `canReport` in `src/domain/vulnerabilities/finding.ts` |
| Users, settings, review queue, Integrity | The functions in `src/services` for each of them |

If you change steps or who may decide, change `src/domain/version-state.ts` too, because it checks the same rules afterwards.

- **More freedom** is easy to add, but ask your auditors first.
- **Stricter rules** make old entries look like violations, unless the check only applies them from a certain date.
- **Two approvals** instead of one need a new status or a new table. Plan this as a project.

## Single sign-on

The app does not have it. [Better Auth](https://better-auth.com) supports it, and `src/lib/auth.ts` is the place to begin. Keep in mind:

- Only the login and logout addresses are reachable. Others must be opened one by one.
- New accounts must be created through `src/services/users.ts`, so that the history knows them.
- Roles must not change without a history entry, also if they come from your directory.

## Update from the original

Keep your changes in few places, and commit them separately. Before you merge a new version, read its [changelog](../CHANGELOG.md). Never change an existing migration in `drizzle/`: add a new one.

After each merge, run `pnpm check`, `pnpm test:e2e`, and `pnpm verify-history` with a copy of your real database.

## Licence

The app is under the [EUPL 1.2](../LICENSE). In short, and without being legal advice:

- You may use and change it, also commercially.
- If you pass it on, **or let others outside your organisation use it over a network**, you have to offer them the source code of your version under the same or a compatible licence.
- Keep the copyright notices, and say what you changed and when.

The font in `assets/` and the packages in `package.json` have their own licences.
