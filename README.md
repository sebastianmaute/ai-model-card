# Model Card Registry

An internal web app that documents AI and machine learning models as model cards, and shows which versions are approved for use.

- **Model cards** with seven sections (purpose, out-of-scope uses, training data, evaluation, limitations, risks, contacts) and optional details such as licence, datasets and file hash.
- **Approval** by someone who did not work on the version. Every approval has an expiry date and can have conditions.
- **History** that can only be added to. A hash chain makes later changes visible.
- **Exports** as PDF, Markdown, JSON, and as an AI bill of materials in CycloneDX 1.6 and SPDX 3.0.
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
| Approver | Read, and approve or reject what they did not work on |
| Admin | Manage users and all models, but never approve |

## Run in production

```
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm build
pnpm start
```

- **HTTPS is required.** Put a reverse proxy in front of the app, and set `BETTER_AUTH_URL` to the public `https://` address.
- **Protect the login limit.** The proxy must set or append `X-Forwarded-For`, must be listed in `TRUSTED_PROXIES`, and must be the only way to reach the app. Otherwise attackers can avoid the limit on login attempts.
- **Limit the database accounts.** Remove a right that only the tests need: `ALTER ROLE modelcard_owner NOCREATEDB;`. Set `DATABASE_OWNER_URL` only while you run migrations.
- **Install security updates**, above all for Next.js and Better Auth. Run `pnpm audit` regularly.
- **Back up** the database, `.env` and the signing key, and try to restore them once:

  ```
  pg_dump -U postgres -Fc -f modelcard.dump modelcard
  ```

## Prove that the history is genuine

Every history entry contains a hash of the entry before it. `pnpm verify-history` recalculates the chain, compares it with all versions and outside proofs, checks that every decision followed the approval rules, and exits with 1 if anything is wrong. Admins and approvers see the same result on the **Integrity** page.

### Outside proofs (optional)

The chain alone does not stop someone with full access to the database, who could recalculate all of it. An outside proof makes this visible, as long as the proof itself is not lost. Both kinds are off by default, and send only a hash:

| Setting in `.env` | Effect |
|---|---|
| `TIMESTAMP_URL=http://…` | An RFC 3161 service signs the newest hash together with the time |
| `BLOCKCHAIN_ANCHORING=opentimestamps` | The public OpenTimestamps calendars write it to the Bitcoin blockchain. This is free and needs no wallet or coins |

Then run `pnpm anchor-history` every day, for example with the Windows Task Scheduler. It adds a proof for the newest entry, completes earlier blockchain proofs (Bitcoin needs some hours), and checks everything. It exits with 1 if something failed, so let the scheduler tell you about that. 

**Save its output every time**, somewhere that database administrators cannot change. The proofs are stored in the same database, so someone with full access could delete them together with the newest entries. To find out, compare a saved `Newest entry` with the current history:

```
pnpm verify-history 12:ab34…
```

Anyone can run a timestamp service with a well-known name. Compare the certificate on the **Integrity** page with the one from your service, and put its fingerprint into `TIMESTAMP_CERTIFICATES`. From then on, others are refused.

### Evidence packages (optional)

1. Set `EVIDENCE_KEY_FILE` to a path outside the project folder that only the app's account can read. On Windows, set these rights yourself, because the command cannot.
2. Run `pnpm create-signing-key` once. It shows the fingerprint of the key.
3. Restart the app. Every card now has an **Evidence package** button. Each download is recorded in the history.
4. Run `pnpm build:tool`, and give auditors `dist/verify-evidence.mjs` and the fingerprint. Send the fingerprint in another way than the packages.

Auditors only need Node.js 22 or later, and no connection:

```
node verify-evidence.mjs FILE --key FINGERPRINT
```

It exits with 0 if all checks passed, 1 if something is wrong, and 2 if it ran without `--key` (or `--ca` and `--signer`, see below): then nobody knows who signed the package. With `--timestamp-cert FINGERPRINT`, it also insists on the certificate of the timestamp service.

The package is an in-toto statement in a DSSE envelope, signed with ECDSA P-256, so other supply-chain tools can read it too. Its timestamps are standard `.tsr` and `.ots` files in Base64. They were made for the 64 characters of the chain hash as text.

#### With a certificate from your company's CA (optional)

Auditors who already trust your CA can then check the signer by name, without getting the fingerprint in another way.

1. Create a request for the signing key. Git for Windows includes `openssl`. In Git Bash, put `MSYS_NO_PATHCONV=1` in front of the command:

   ```
   openssl req -new -key evidence-key.pem -subj "/CN=Model Card Registry" -out evidence.csr
   ```

2. Have your CA issue a certificate for digital signatures from it. Never send the key itself.
3. Save the certificate in PEM format, followed by the certificates of any CAs in between, and set `EVIDENCE_CERTIFICATE_FILE` to its path. Restart the app. Later renewals do not need a restart.

```
node verify-evidence.mjs FILE --ca CA.pem --signer "Model Card Registry"
```

`CA.pem` is the root certificate, which the auditor should get from the CA. The name matters, because a CA certifies many other services too. The tool works offline, so it cannot see whether a certificate was revoked.

If `TIMESTAMP_URL` is set as well, the app gets a timestamp for each package when it is downloaded, so that the package can still be checked after the certificate has expired (together with `--timestamp-cert`). This is the only connection that the web app itself makes to the outside. If the service does not answer, the package is made without the timestamp. While the certificate is expired, no packages can be made.

**What it does not prove:** the signature shows that this registry issued the package. It is not a personal signature of the approver, and it does not show that the content of a card is true.

### Laws and standards

The registry can support work on the EU AI Act, ISO/IEC 27037 and NIST SP 800-86, but it does not make anything compliant, and this is not legal advice.

Articles 19 and 26 of the EU AI Act ask for logs of high-risk systems to be kept for at least six months. Those logs come from the system that uses the model. This app does not store them, but each card can say where they are and for how long they are kept.

## Known limits

- An admin who sets someone's password could sign in as them. The history shows that the password was set. Only single sign-on removes this risk.
- A model's name and owner cannot be changed. If an owner leaves, an admin can still manage the model.
- History cannot be changed, so personal data in it cannot be erased. Do not write personal data into reasons and conditions. Every approval also keeps the name of the approver.
- The text of a draft is not protected by the history until it is submitted.
- The integrity check does not notice if someone gives a user another role directly in the database.
- The app shows who signed a timestamp, but does not decide whether you should trust them. Set `TIMESTAMP_CERTIFICATES` for that. It also does not look up Bitcoin blocks: compare the merkle root yourself.
- PDF exports show Latin, Greek and Cyrillic letters. Others, such as Chinese characters and emoji, appear as boxes. All other formats contain them.

## Develop

| Command | Effect |
|---|---|
| `pnpm check` | Lint, types, unit and integration tests |
| `pnpm test:e2e` | Production build and browser tests (first run `pnpm exec playwright install chromium`) |
| `pnpm test:coverage` | Unit and integration tests with a coverage report |
| `pnpm db:generate --name NAME` | New migration after a change in `src/db/` |

The tests create their own databases `modelcard_test_1` to `modelcard_test_4` and `modelcard_e2e`, and never touch `modelcard`.

The design is in [docs/superpowers/specs](docs/superpowers/specs/2026-12-24-model-registry-design.md). Some files were adapted from AI PM Cockpit 1.23.1 (EUPL-1.2) and say so in their first line. The font in `assets/` has its own licence next to it.
