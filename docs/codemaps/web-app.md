# Web app

Pages load data through services. Changes go through server actions, which are always in files called `actions.ts`.

## `src`

| File | Purpose |
|---|---|
| `proxy.ts` | Content security policy with a nonce for each request |

## `src/app`

| File | Purpose |
|---|---|
| `api/auth/[...all]/route.ts` | Login and logout, and nothing else of Better Auth |
| `error.tsx` | Page for unexpected errors |
| `globals.css` | Colours and basic styles |
| `layout.tsx` | Frame of all pages, title |
| `login/login-form.tsx` | Login form |
| `login/message.ts` | Text for a failed login |
| `login/page.tsx` | Login page |
| `not-found.tsx` | Unknown address |

## `src/app/(app)`

Everything behind the login. The folder name is not part of the address.

| File | Purpose |
|---|---|
| `account/actions.ts` | Change your own password |
| `account/page.tsx` | Your role and password |
| `account/password-form.tsx` | Password form |
| `integrity/page.tsx` | Result of the integrity check, and outside proofs |
| `layout.tsx` | Navigation and footer |
| `models/[id]/new-version-dialog.tsx` | Dialog for a new version |
| `models/[id]/page.tsx` | A model with its versions |
| `models/new/new-model-form.tsx` | Form for a new model |
| `models/new/page.tsx` | Page for a new model |
| `not-found.tsx` | Something that does not exist, with navigation |
| `page.tsx` | Registry |
| `review/page.tsx` | Review queue |
| `settings/actions.ts` | Timestamp service and certificate |
| `settings/page.tsx` | Settings |
| `settings/request/route.ts` | Certificate request as a file |
| `users/actions.ts` | Create and change users |
| `users/page.tsx` | Users and account history |
| `users/user-dialogs.tsx` | Dialogs for users |
| `versions/[id]/actions.ts` | Create models and versions, save cards, all steps of the review |
| `versions/[id]/components/actions.ts` | Preview and save component lists |
| `versions/[id]/components/page.tsx` | Components |
| `versions/[id]/edit/page.tsx` | Edit the card |
| `versions/[id]/evidence/route.ts` | Evidence package as a file |
| `versions/[id]/export/[format]/route.ts` | All other exports |
| `versions/[id]/findings/actions.ts` | Answer, confirm, add and take over findings |
| `versions/[id]/findings/page.tsx` | Vulnerabilities |
| `versions/[id]/history/page.tsx` | History of a version |
| `versions/[id]/page.tsx` | The card |

## `src/components`

| File | Purpose |
|---|---|
| `app-nav.tsx` | Navigation |
| `card-form.tsx` | Form for card and details |
| `certificate-form.tsx` | Request, upload and remove a certificate |
| `component-form.tsx` | Upload with preview, add and remove packages |
| `details-fields.tsx` | Fields for the model details |
| `empty-state.tsx` | Text in place of an empty list |
| `finding-forms.tsx` | Add a finding, take over answers |
| `finding-selection.tsx` | Select findings, then answer or confirm them |
| `findings-list.tsx` | List of findings |
| `form-dialog.tsx` | Button that opens a form |
| `form.tsx` | Runs actions, shows errors, connects labels for screen readers |
| `markdown.tsx` | Shows card text safely |
| `not-found-message.tsx` | Text for missing pages |
| `pagination.tsx` | Page numbers |
| `provider-form.tsx` | Choose and trust a timestamp service |
| `registry-filters.tsx` | Search and filters |
| `registry-table.tsx` | Table of versions |
| `settings-tables.tsx` | Trusted certificates and changes of settings |
| `sign-out-button.tsx` | Logout |
| `status-badge.tsx` | Coloured status |
| `style-nonce.tsx` | Lets dialogs add styles under the security policy |
| `unsaved-changes.ts` | Asks before typed text is lost |
| `vulnerability-notice.tsx` | Shows the notices about vulnerabilities |
| `workflow-buttons.tsx` | Submit, approve, reject and so on |

## `src/lib`

| File | Purpose |
|---|---|
| `action-result.ts` | Result of an action, and `logError` |
| `actor.ts` | Who is signed in: `requireActor`, `runAsActor` |
| `auth-client.ts` | Login from the browser |
| `auth.ts` | Better Auth: sessions, limits, allowed addresses |
| `csp-nonce.ts` | Reads the nonce in the browser |
| `dates.ts` | Today in UTC, and dates as text |
| `detail-rows.ts` | Model details as labelled rows |
| `download.ts` | Headers for downloads |
| `env.ts` | Settings from `.env` |
| `evidence-key.ts` | Loads the signing key and its certificate |
| `fetch-bytes.ts` | Asks outside services, with limits for time and size |
| `filename-stem.ts` | Safe file names |
| `format-markdown.ts` | Formats Markdown with a time limit |
| `json-fields.ts` | Reads JSON in which anything can be wrong |
| `labels.ts` | Texts for statuses, roles, answers and history entries |
| `load-page.ts` | Opens a page with a full reload |
| `markdown-limits.ts` | Finds Markdown that would take too long |
| `page-titles.ts` | Titles of browser tabs |
| `pages.ts` | Turns "not found" and "not allowed" into the same page |
| `password-rules.ts` | Length of passwords |
| `registry-params.ts` | Filters in the address |
| `summary-options.ts` | Whether vulnerability checks are on |
| `time-limit.ts` | Stops a calculation after some time |
| `utils.ts` | Joins CSS classes |
| `version.ts` | Version from `package.json` |
| `vulnerability-notice.ts` | The only place for texts about vulnerabilities |
