# Model Card Registry: Design

Status: behaviour approved in conversation on 2026-12-24. The user then chose TypeScript and PostgreSQL, and accepted Next.js with shadcn/ui. Items marked **(call)** were filled in while writing this up and were not discussed.

## Intent

An internal web app for one organisation that documents AI/ML models in a consistent format and shows which versions are approved for use, under which conditions, and who approved them.

The working assumption is that this serves AI governance. The user approved the design without confirming the audience, so no specific regulation (EU AI Act, ISO 42001) is claimed or mapped.

## Goals

- Anyone in the organisation can quickly find out whether a model may be used, and on what conditions.
- Every approval can be traced to a person, a time and the exact card content approved.
- In-house and third-party models go through the same process.

## Non-goals for the first version

- Storing model files, running models or monitoring them
- Automatic imports from tools such as MLflow
- Company single sign-on (planned next; local accounts for now)
- Email notifications **(call)**

## Anti-goals

- A model appears approved when its approval has expired or its card has changed.
- Someone, including an admin, approves their own work.

## Approaches

| Approach | Trade-off |
|---|---|
| **Internal web app (picked)** | Enforces the rules and suits non-technical users; needs hosting |
| Markdown/YAML cards in Git, approved by pull request | Very little to build, but shuts out non-developers; conditions and expiry are hard to enforce |
| Extend an existing registry such as MLflow | Fits ML teams, but handles third-party models and governance sign-off poorly |

The user was shown only the web app, and accepted it. The alternatives are recorded here for reference.

## Behaviour

### Models and versions

- A model has a name, an owner, an origin (in-house or third-party) and a provider if third-party.
- A model has one or more versions. Each version has its own card, risk level (Low, Medium, High), status and approval.
- A new version starts as a copy of the previous version's card **(call)**.
- Approving a new version leaves older approved versions approved until they are retired or expire, since teams may run both **(call)**.

### Card sections

| Section | Required to submit |
|---|---|
| Purpose | yes |
| Out-of-scope uses | yes |
| Training data | yes; for third-party models, "not disclosed by provider" is acceptable |
| Evaluation results | yes |
| Limitations | yes |
| Risks and mitigations | yes |
| Contacts | yes |

Sections are Markdown text **(call)**. Rendered output is sanitised.

### Status

| From | Action | To | Who |
|---|---|---|---|
| Draft | submit | In review | model owner, admin |
| In review | withdraw | Draft | model owner, admin |
| In review | approve | Approved | eligible approver |
| In review | reject, reason required | Rejected | eligible approver |
| Rejected | reopen | Draft | model owner, admin |
| Approved | retire, reason required | Retired | model owner, approver, admin |

- Approval requires an expiry date and may carry conditions. The expiry date is the "review due" date.
- An approved version past its expiry date is shown as **Expired** and is excluded from the approved list. This is worked out when read, so it does not depend on a scheduled job **(call)**.
- A decision applies to the exact card the approver was looking at. If the card was changed and resubmitted in the meantime, the decision is refused and the approver must reload.
- Only Draft cards can be edited. Changing an approved card means creating a new version.

### Who can approve

An eligible approver holds the approver role and is not the model's owner, the version's submitter or anyone who edited that version. Holding the admin role does not bypass this.

### Roles

| Role | Can do |
|---|---|
| Viewer | Read the registry, cards and history; export |
| Model owner | Viewer rights, plus create models and manage their own |
| Approver | Viewer rights, plus approve, reject and retire |
| Admin | Manage users; create and manage any model |

A user has exactly one role **(call)**, so an admin cannot approve. All pages require login.

### Accounts (calls)

- Users log in with email and password. There is no public sign-up; admins create accounts.
- Users can change their own password, which ends all their sessions. Admins can set a new one for a user, which ends that user's sessions.
- Deactivating a user or changing their role takes effect on their next request. The last active admin cannot be demoted or deactivated.
- There is no "log in as another user" feature, because it would let an admin approve as someone else.
- **Known limit:** an admin who sets someone's password could log in as them. Password resets are recorded in the history, but only single sign-on removes this risk.
- **Known limit:** a model's name and owner cannot be changed in the first version. If an owner leaves, an admin can still manage the model.

### History

Each action on a model or an account records who, when, what, and any reason or conditions. Submissions and approvals also store a snapshot of the card. Passwords are never recorded. The app's database account may only read and add entries, and triggers also block updates, deletes and truncation. A database administrator could still disable these protections.

### Pages

- **Registry:** searchable by name, owner and provider; filters for status, risk and origin; opens on approved versions.
- **Model page:** its versions, with status and conditions shown prominently.
- **Card:** view, edit (Draft only), history, and export as Markdown, PDF and JSON. Exports include status, conditions, approver and expiry.
- **Review queue:** versions awaiting a decision.
- **Users:** admin only; includes the history of account changes.
- **Account:** change your own password.

## Technical choices

Chosen by the user:

- **TypeScript** with **Next.js** (App Router), **shadcn/ui** and **Tailwind CSS**
- **PostgreSQL**, version 17 or newer, installed locally by the user

Proposed to the user alongside the framework:

- **Drizzle ORM** with SQL migrations, **Better Auth** for login, **Zod** for validation, **Vitest** and **Playwright** for tests, **pnpm** for packages

Requested by the user:

- **Reuse code from AI PM Cockpit where it fits.** That covers its colours, browser security policy, file naming, lint setup and accessibility checks. The plan lists each file and what was left out.

Calls:

- **Two database accounts.** `modelcard_owner` runs migrations. `modelcard_app` runs the app with only the rights it needs.
- **Better Auth without its admin plugin,** which would add impersonation and further account endpoints. Only its sign-in and sign-out endpoints are reachable.
- **Rules live in a domain layer** without web or database code. Pages and server actions call services, and services apply the rules and write the history entry in the same transaction.
- **PDFs are made with pdfkit** and a bundled font, so no browser or native tool is needed.
- **Secrets** come from the environment. The first admin is created by a command, with no default password.
- **Accessibility:** pages have no serious or critical findings against WCAG 2.1 A and AA in automated checks.
- **Light mode only** in the first version.

## Left to the builder

Visual styling, page layout, module boundaries within the layering above, and exact wording.

## Done when

- Every status change, permission and approval restriction above has an automated test, including attempts that must be refused.
- An end-to-end test covers create, submit, approve, find in the registry and export.
- Test coverage is at least 80%.
