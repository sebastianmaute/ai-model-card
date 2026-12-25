# Model Card Registry

An internal web app that documents AI and machine learning models as model cards, and shows which versions are approved for use.

- **Model cards** with seven sections (purpose, out-of-scope uses, training data, evaluation, limitations, risks, contacts) and optional details such as licence, datasets and file hash.
- **Approval** by someone who did not work on the version. Every approval has an expiry date and can have conditions.
- **History** that can only be added to. A hash chain makes later changes visible.
- **Exports** as PDF, Markdown, JSON, and as an AI bill of materials in CycloneDX 1.6 and SPDX 3.0.
- **Known vulnerabilities** in the software that a version runs with, what the owner says about them, and who confirmed it.
- **Evidence packages** that an auditor can check without this app.

## Set up

You need Node.js 26, pnpm 12 and PostgreSQL 17 or later. Docker is not needed.

1. Install the packages: `pnpm install`
2. Create the database and its two accounts. This asks for a new password for each account:

   ```
   psql -U postgres -f scripts/setup-db.sql
   ```

3. Copy `.env.example` to `.env` and fill it in. The file explains each setting.
4. Create the tables: `pnpm db:migrate`
5. Create the first admin in a terminal. You choose the password: `pnpm create-admin`
6. Start the app with `pnpm dev`, and open <http://localhost:3000>.

The admin adds everyone else on the **Users** page.

| Role | Can do |
|---|---|
| Viewer | Read and export everything |
| Model owner | Also create models, edit and submit their own |
| Approver | Read, and approve or reject what they did not work on, and confirm answers about vulnerabilities |
| Admin | Manage users, settings and all models, but never approve |

## Run in production

```
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm build
pnpm start
```

- **HTTPS is required.** Put a reverse proxy in front of the app, and set `BETTER_AUTH_URL` to the public `https://` address.
- **Protect the login limit.** The proxy must set or append `X-Forwarded-For`, must be listed in `TRUSTED_PROXIES`, and must be the only way to reach the app. Otherwise attackers can avoid the limit on login attempts.
- **Pass on the public address.** The proxy must send the public host name as `Host` or `X-Forwarded-Host`. Otherwise login works, but every form is refused. It must also allow requests of 6 MB, because component files can have 5 MB. For nginx: `proxy_set_header Host $host;` and `client_max_body_size 6m;`.
- **Limit the database accounts.** Remove a right that only the tests need: `ALTER ROLE modelcard_owner NOCREATEDB;`. Set `DATABASE_OWNER_URL` only while you run migrations.
- **Install security updates**, above all for Next.js and Better Auth. Run `pnpm audit` regularly.
- **Back up** the database, `.env` and the signing key, and try to restore them once:

  ```
  pg_dump -U postgres -Fc -f modelcard.dump modelcard
  ```

### Update

1. Back up the database, `.env` and the signing key as above.
2. Stop the app. `pnpm build` replaces files that a running app needs, and an old app may not fit the new tables.
3. Read in [CHANGELOG.md](CHANGELOG.md) what changed since your version, which signed-in users see at the bottom of every page. Get the new version, and compare `.env.example` with your `.env` for new settings.
4. Set `DATABASE_OWNER_URL`, and run:

   ```
   pnpm install --frozen-lockfile
   pnpm db:migrate
   pnpm build
   ```

5. Remove `DATABASE_OWNER_URL` again, and start the app with `pnpm start`.
6. Run `pnpm verify-history`, and compare the result with output that you saved before. If you use evidence packages, also run `pnpm build:tool` and give auditors the new file.

7. If the vulnerability check is switched on, look for your own packages on the **Components** pages. The app now recognises more private repositories, but only in files uploaded from now on. Add patterns for the others to `VULNERABILITY_PRIVATE_PACKAGES`, which also apply to saved lists.

If something goes wrong, stop the app and restore the backup together with the old version.

## Check for known vulnerabilities (optional)

A version can list the software it runs with. A daily command then asks [OSV.dev](https://osv.dev) for known vulnerabilities in it, and marks those that [CISA](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) lists as exploited.

1. **List the components.** While a version is a draft, its owner uploads a file on the **Components** page, or adds packages by hand. The file can be CycloneDX or SPDX 2.2/2.3, as JSON, with up to 5 MB and 5,000 packages. [Syft](https://github.com/anchore/syft) and [Trivy](https://trivy.dev) create it from a container image or folder:

   ```
   syft IMAGE -o cyclonedx-json > components.json
   trivy image --format cyclonedx --output components.json IMAGE
   ```

   A preview shows what will be saved, which names would be sent, and what cannot be checked and why. Packages without a usable address (`purl`) stay in the list and count as not checked. You can remove them and add the right package by hand.

2. **Switch the check on** in `.env`:

   | Setting | Effect |
   |---|---|
   | `VULNERABILITY_SOURCE=osv` | Switches the check on. It is off by default |
   | `VULNERABILITY_PRIVATE_PACKAGES=@our-company/*` | Names of your own packages, which are never sent. `*` stands for any text |
   | `VULNERABILITY_PUBLIC_MIRRORS=https://…` | Internal mirrors that only pass on public packages. Packages from any other internal address count as private |

3. **Run `pnpm check-vulnerabilities` every day**, for example with the Windows Task Scheduler, after `pnpm anchor-history`. It exits with 1 if a source failed. Then nothing is changed, and after three days without a complete check, the pages say "Check out of date".

**What leaves the network:** for each package its ecosystem, name and version (npm, Go and RubyGems names also in lower case), for Linux packages those of the source package together with the release. OSV also sees your address. Names of models and people are never sent. Only the command connects to OSV and CISA, not the web app. Before you switch it on, look through the names in the preview for internal ones that no pattern covers. The app recognises packages from a private repository only if the file names it, and not every tool does that. An `https` or `git+https` address on an unknown host is not enough, because tools also write home pages there.

**Who does what:** findings that are critical, high, of unknown severity, exploited or malicious need an answer. The model's owner or an admin answers "Affected", "Not affected" or "Fixed" with a reason. For these findings, the last two only count once an approver who did not work on the version has confirmed them. Problems of the model itself, such as a prompt injection, can be added by hand and are answered in the same way. A version with unanswered findings can still be approved, and the approval records which ones were open.

"No known vulnerabilities" only appears after a complete check in the last three days that covered every component, and if no answer is missing or out of date. If findings were answered as not affected or fixed, it says "No open vulnerabilities" and how many, because OSV still reports them.

## Prove that the history is genuine

Every history entry contains a hash of the entry before it. `pnpm verify-history` recalculates the chain, compares it with all versions and outside proofs, checks that every decision followed the approval rules, and exits with 1 if anything is wrong. Admins and approvers see the same result on the **Integrity** page.

### Outside proofs (optional)

The chain alone does not stop someone with full access to the database, who could recalculate all of it. An outside proof makes this visible, as long as the proof itself is not lost. Both kinds are off by default, and send only a hash:

- **A timestamp service** (RFC 3161) signs the newest hash together with the time. An admin chooses it on the **Settings** page: enter the address, click **Test**, compare the fingerprint with the one that the provider publishes, and click **Trust and save**.
- **The Bitcoin blockchain**, through the public OpenTimestamps calendars. This is free and needs no wallet or coins. Set `BLOCKCHAIN_ANCHORING=opentimestamps` in `.env`.

Then run `pnpm anchor-history` every day, for example with the Windows Task Scheduler. It adds a proof for the newest entry, completes earlier blockchain proofs (Bitcoin needs some hours), and checks everything. It exits with 1 if something failed, so let the scheduler tell you about that. 

**Save its output every time**, somewhere that database administrators cannot change. The proofs are stored in the same database, so someone with full access could delete them together with the newest entries. To find out, compare a saved `Newest entry` with the current history:

```
pnpm verify-history 12:ab34…
```

#### Whom the app trusts

Anyone can run a timestamp service with a well-known name, so only the fingerprint of its certificate counts. Once a certificate is trusted, timestamps with any other are refused, and stored ones are reported as "unexpected signer". Services change their certificate every few years. Test and trust the new one then, and keep the old one, because it belongs to the earlier proofs.

Every change on the **Settings** page becomes a history entry with the name of the admin. Approvers see the trusted certificates and the changes on the **Integrity** page.

**Values in `.env` win over the page,** each on its own:

| Setting in `.env` | Instead of |
|---|---|
| `TIMESTAMP_URL` | The address of the provider |
| `TIMESTAMP_CERTIFICATES` | The trusted certificates, as SHA-256 fingerprints separated by commas |
| `EVIDENCE_CERTIFICATE_FILE` | The certificate from your CA (see below) |

**Use `TIMESTAMP_CERTIFICATES` for the strongest protection.** Someone with full access to the database could rewrite the history, trust a certificate of their own and replace the proofs, and everything would look confirmed. They cannot do that if the list is in `.env`, on a server that they do not control. Both commands print the trusted certificates and where they are set, so saved output shows it too.

### Evidence packages (optional)

1. Set `EVIDENCE_KEY_FILE` to a path outside the project folder that only the app's account can read. On Windows, set these rights yourself, because the command cannot.
2. Run `pnpm create-signing-key` once. It shows the fingerprint of the key.
3. Restart the app. Every card now has an **Evidence package** button. Each download is recorded in the history.
4. Run `pnpm build:tool`, and give auditors `dist/verify-evidence.mjs` and the fingerprint. Send the fingerprint in another way than the packages.

Auditors only need Node.js 22 or later, and no connection:

```
node verify-evidence.mjs FILE --key FINGERPRINT
```

It exits with 0 if all checks passed, 1 if something is wrong, and 2 if it ran without `--key` (or `--ca` and `--signer`, see below): then nobody knows who signed the package. With `--timestamp-cert FINGERPRINT`, it also insists that every timestamp has the certificate of the timestamp service, and that one of them covers the last approval. A package that was downloaded right after the approval therefore fails until the daily command has got the next timestamp.

The package is an in-toto statement in a DSSE envelope, signed with ECDSA P-256, so other supply-chain tools can read it too. Its timestamps are standard `.tsr` and `.ots` files in Base64. They were made for the 64 characters of the chain hash as text.

#### With a certificate from your company's CA (optional)

Auditors who already trust your CA can then check the signer by name, without getting the fingerprint in another way.

1. As an admin, click **Download request** on the **Settings** page. The file contains only the public part of the signing key.
2. Have your CA issue a certificate for digital signatures from it. Never send the key itself.
3. Put the certificate and those of any CAs in between into one file in PEM format, in this order, and upload it on the **Settings** page.

From 30 days before the certificate ends, the **Settings** and **Integrity** pages show a warning. Repeat the steps then.

You can also do this on the server. Git for Windows includes `openssl`. In Git Bash, put `MSYS_NO_PATHCONV=1` in front of the command:

```
openssl req -new -key evidence-key.pem -subj "/CN=Model Card Registry" -out evidence.csr
```

Then set `EVIDENCE_CERTIFICATE_FILE` to the path of the file from step 3, and restart the app. Later renewals do not need a restart.

To check a package with the certificate:

```
node verify-evidence.mjs FILE --ca CA.pem --signer "Model Card Registry"
```

`CA.pem` is the root certificate, which the auditor should get from the CA. The name matters, because a CA certifies many other services too. The tool works offline, so it cannot see whether a certificate was revoked.

If a timestamp provider is chosen as well, the app gets a timestamp for each package when it is downloaded, so that the package can still be checked after the certificate has expired (together with `--timestamp-cert`). The web app itself only connects to the outside for this, and when an admin tests or saves a provider. If the service does not answer, the package is made without the timestamp. While the certificate is expired, no packages can be made.

**What it does not prove:** the signature shows that this registry issued the package. It is not a personal signature of the approver, and it does not show that the content of a card is true.

### Laws and standards

The registry can support work on the EU AI Act, ISO/IEC 27037 and NIST SP 800-86, but it does not make anything compliant, and this is not legal advice.

Articles 19 and 26 of the EU AI Act ask for logs of high-risk systems to be kept for at least six months. Those logs come from the system that uses the model. This app does not store them, but each card can say where they are and for how long they are kept.

## Known limits

- An admin who sets someone's password could sign in as them. The history shows that the password was set. Only single sign-on removes this risk.
- A model's name and owner cannot be changed. If an owner leaves, an admin can still manage the model.
- History cannot be changed, so personal data in it cannot be erased. Do not write personal data into reasons and conditions. Every approval also keeps the name of the approver.
- The text of a draft is not protected by the history until it is submitted.
- The integrity check protects the name and date of an uploaded component file only if it was uploaded after the update that added migration 0012. For an earlier one, upload the file again in a draft.
- The integrity check does not notice if someone gives a user another role directly in the database.
- The integrity check compares answers about vulnerabilities with the history, including which vulnerability and component they are about, but not everything the last check found, such as a severity. If someone hides a finding directly in the database, only the next `pnpm check-vulnerabilities` brings it back.
- The app shows who signed a timestamp, but an admin has to decide whether to trust them. It also does not look up Bitcoin blocks: compare the merkle root yourself.
- The vulnerability check only finds published advisories. Those for models and proprietary software are mostly missing.
- The app cannot know whether a component list matches what is really running.
- A component list can only change in a draft. To check a version that was approved without one, create a new version.
- OSV does not say whether it knows a package. A misspelt name looks the same as a package without vulnerabilities.
- If OSV refuses a single package, this package counts as not checked, and the command names it. If OSV refuses more than 20, the whole check fails.
- CycloneDX and SPDX exports mark internal packages, including those that match `VULNERABILITY_PRIVATE_PACKAGES` (property `model-card-registry:internal`, or a comment). Other tools may ignore this and send their names to outside services.
- Packages of Red Hat, SUSE and other RPM-based systems, and Linux releases that OSV does not know, count as not checked.
- PDF exports show Latin, Greek and Cyrillic letters. Others, such as Chinese characters and emoji, appear as boxes. All other formats contain them.

## Develop

| Command | Effect |
|---|---|
| `pnpm check` | Lint, types, unit and integration tests |
| `pnpm test:e2e` | Production build and browser tests (first run `pnpm exec playwright install chromium`) |
| `pnpm test:coverage` | Unit and integration tests with a coverage report |
| `pnpm db:generate --name NAME` | New migration after a change in `src/db/` |

The tests create their own databases `modelcard_test_1` to `modelcard_test_8` and `modelcard_e2e`, and never touch `modelcard`.

The design is in [docs/superpowers/specs](docs/superpowers/specs/2026-12-24-model-registry-design.md), and that of the vulnerability checks [next to it](docs/superpowers/specs/2026-12-24-vulnerability-registers-design.md), together with that of the [settings](docs/superpowers/specs/2026-12-24-app-settings-design.md).

### Release a version

The numbers follow [Semantic Versioning](https://semver.org/). [CHANGELOG.md](CHANGELOG.md) says what counts as major, minor and patch here.

1. Collect changes in the changelog under `## [Unreleased]` while you work.
2. For a release, choose the number, enter it as `version` in `package.json`, and turn that heading into `## [1.2.3] - 2026-12-31`. A test fails if the two numbers differ.
3. Run `pnpm check` and `pnpm test:e2e`, and merge into `main`.
4. Mark that commit: `git tag -a v1.2.3 -m "Version 1.2.3"`, then `git push origin v1.2.3`.

## Licence

Copyright © 2026 Sebastian Maute

Licensed under the EUPL, version 1.2. The full text is in [LICENSE](LICENSE).

Some files were adapted from AI PM Cockpit 1.23.1, which has the same licence and copyright holder. They say so in their first line. The font in `assets/` has its own licence next to it.
