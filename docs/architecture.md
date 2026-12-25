# Architecture

How the app is built and why. For what is in which file, see the [codemaps](codemaps/README.md). To change something, see [Adapting](adapting.md).

- [Overview](#overview)
- [Layers](#layers)
- [Data](#data)
- [Life of a version](#life-of-a-version)
- [How a change is saved](#how-a-change-is-saved)
- [How the history is protected](#how-the-history-is-protected)
- [How vulnerabilities are checked](#how-vulnerabilities-are-checked)
- [How a page is protected](#how-a-page-is-protected)
- [Decisions](#decisions)

## Overview

```mermaid
flowchart LR
  people[People with a browser] -->|HTTPS| proxy[Reverse proxy]
  proxy --> app[Next.js app]
  app --> db[(PostgreSQL)]
  jobs[Daily commands] --> db
  jobs -.->|hash| tsa[Timestamp service]
  jobs -.->|mixed hash| ots[OpenTimestamps]
  jobs -.->|package names and versions| osv[OSV.dev]
  jobs -.->|download only| cisa[CISA]
  app -.->|hash| tsa
  app -->|evidence package| auditor[Auditor with the offline tool]
```

Dotted lines are off by default. There is one app, one database, and no queue or cache server.

## Layers

```mermaid
flowchart TD
  web["src/app, src/components<br>pages, actions, routes"] --> services
  scripts["scripts/<br>commands"] --> services
  services["src/services<br>load, apply the rules, write"] --> domain
  services --> evidence["src/evidence, src/anchors<br>proofs and signatures"]
  services --> db["src/db<br>tables"]
  web --> exports["src/exports<br>files"]
  web --> sbom["src/sbom<br>component files"]
  scripts --> sources["src/sources<br>OSV, CISA"]
  tool["tools/<br>offline tool"] --> evidence
  evidence --> domain["src/domain<br>rules without database or web"]
  sources --> domain
  exports --> domain
  sbom --> domain
```

The picture shows the main direction. `src/lib` holds settings, login and small helpers, and is used by most parts.

| Rule | Reason |
|---|---|
| `src/domain` imports nothing from Next.js, Drizzle or Better Auth | The rules can be tested in milliseconds, and used in the offline tool |
| Pages, actions and routes contain no rules | Commands and tests get the same behaviour through the services |
| What `src/evidence/check.ts` imports needs no database, settings or Next.js | It is bundled into the offline tool |
| Only `scripts/check-vulnerabilities.ts` uses a source | Opening a page never sends anything |

## Data

```mermaid
erDiagram
  users ||--o{ models : owns
  models ||--|{ model_versions : has
  model_versions ||--o{ version_components : "runs with"
  model_versions ||--o{ findings : has
  findings ||--o{ finding_events : "answers and decisions"
  model_versions |o--o{ history_entries : "is recorded in"
  history_entries ||--o{ history_anchors : "is proven by"
```

Better Auth adds `accounts`, `sessions`, `verifications` and `rate_limits`.

- **`history_entries`, `history_anchors` and `finding_events` can only grow.** Rights and triggers refuse changes.
- **Settings have no table.** The newest `change_settings` entry in the history is the setting, so changes are recorded and protected like everything else.
- **"Expired" is not stored.** It is calculated from the date, so that no job has to run in time.
- **Two database accounts.** `modelcard_owner` runs migrations. `modelcard_app` runs the app and has only the rights that it needs.

## Life of a version

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> InReview: submit
  InReview --> Draft: withdraw
  InReview --> Approved: approve
  InReview --> Rejected: reject
  Rejected --> Draft: reopen
  Approved --> Retired: retire
  Approved --> Expired: the date passes
```

`src/domain/lifecycle.ts` contains the steps and who may do them. Whoever owned, created, edited or submitted a version, or answered its findings, cannot decide about it. The history says who that was.

## How a change is saved

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as Server action
  participant S as Service
  participant D as PostgreSQL
  B->>A: form
  A->>A: runAsActor: who is it, still active?
  A->>S: actor and input
  S->>S: check the input
  S->>D: begin, lock the version
  S->>S: ask the domain: allowed now?
  S->>D: write the change
  S->>D: write the history entry (last)
  S->>D: commit
  A-->>B: result, or an error next to the text
```

- **The change and its history entry are in one transaction.** There is never one without the other.
- **The entry comes last,** because it takes a lock that all other writers wait for.
- **People approve what they saw.** Forms send the revision of the card and a mark of the open findings. If either has changed, nothing is saved.
- **Actions never redirect to the login page,** because the typed text would be lost.

## How the history is protected

Each level protects against someone with more power:

| Level | Protects against | Where |
|---|---|---|
| Rights and triggers | Mistakes, and a taken-over app | `drizzle/` |
| Hash chain | Someone who switches the triggers off and changes single entries | `src/domain/chain.ts` |
| Outside proofs | Someone who recalculates the whole chain | `src/anchors` |
| Evidence packages | Someone who later claims that an approval looked different | `src/evidence` |

The integrity check in `src/services/integrity.ts` recalculates the chain. It also **replays** the history of each version (`src/domain/version-state.ts`), and compares the result with what is stored. So it reports a status that was changed directly in the database, and also an approval that breaks the rules.

What a reviewer sees is stored in the entry as a snapshot (`src/services/snapshot.ts`). What is missing there could be changed after the approval without anyone noticing.

[Evidence](evidence.md) explains how to set this up, and [Known limits](known-limits.md) what it cannot do.

## How vulnerabilities are checked

```mermaid
flowchart LR
  file[CycloneDX or SPDX file] --> sbom[src/sbom reads it]
  sbom --> list[(Component list)]
  list --> lookup["lookup.ts<br>what may be asked"]
  lookup -->|public packages| source[OSV and CISA]
  lookup -->|the rest| skipped[Shown as not checked]
  source --> sync["finding-sync.ts<br>compare with stored findings"]
  sync --> findings[(Findings)]
  findings --> summary["summary.ts<br>is it clean?"]
```

The worst mistake would be to show "nothing found" because nothing was asked. Therefore:

- A source answers completely or fails, and a failed check changes nothing.
- Everything that was not checked stays visible, with the reason.
- One function (`summaryOf`) decides whether a version is clean, and one (`noticeOf`) puts that into words.
- A wrong name counts as "not checked", because sources answer unknown names with "nothing found".

## How a page is protected

1. `src/proxy.ts` creates a nonce for each request, and adds the content security policy. Pages are therefore never prerendered.
2. Every page and route calls `requireActor()` itself. Layouts and the proxy do not protect them.
3. The user is read from the database each time, so that a deactivation counts at once.
4. The service checks the rights again. Hidden buttons are only a convenience.

`tests/unit/guards.test.ts` fails if a page or action forgets its check.

## Decisions

| Decision | Reason | Cost |
|---|---|---|
| One Next.js app for pages and server | One thing to install and update | No public API |
| History in the same database | One transaction, one backup | Needs outside proofs against database administrators |
| Admins never approve | They can give themselves any role, but the history shows it | At least two people are needed |
| Blockchain only as an option | A timestamp service is enough for most, and is easier to explain | – |
| in-toto and DSSE for packages | Known formats with existing tools | – |
| The app's key signs, not each approver | Personal signatures need single sign-on first | A package does not prove who sat at the keyboard |
| Vulnerability check only as a command | Clear moment when data leaves the network | Must be scheduled |
| No Better Auth admin plugin | It would add ways to change users without a history entry | Own code in `users.ts` |
| PDFs with pdfkit | No browser needed on the server | Shows Markdown as written |

The [designs](superpowers/specs/) and [plans](superpowers/plans/) from the time of building contain more reasons. They are not kept up to date.
