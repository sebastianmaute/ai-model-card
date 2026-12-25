# Prove that the history is genuine

For admins who set up proofs and evidence packages. Auditors who received a package can go straight to the [auditor guide](auditor-guide.md).

Every history entry contains a hash of the entry before it. `pnpm verify-history` recalculates the chain, compares it with all versions and outside proofs, checks that every decision followed the approval rules, and exits with 1 if anything is wrong. Admins and approvers see the same result on the **Integrity** page.

## Outside proofs (optional)

The chain alone does not stop someone with full access to the database, who could recalculate all of it. An outside proof makes this visible, as long as the proof itself is not lost. Both kinds are off by default, and send only a hash:

- **A timestamp service** (RFC 3161) signs the newest hash together with the time. An admin chooses it on the **Settings** page: enter the address, click **Test**, compare the fingerprint with the one that the provider publishes, and click **Trust and save**.
- **The Bitcoin blockchain**, through the public OpenTimestamps calendars. This is free and needs no wallet or coins. Set `BLOCKCHAIN_ANCHORING=opentimestamps` in `.env`.

Then run `pnpm anchor-history` every day, for example with the Windows Task Scheduler. It adds a proof for the newest entry, completes earlier blockchain proofs (Bitcoin needs some hours), and checks everything. It exits with 1 if something failed, so let the scheduler tell you about that.

**Save its output every time**, somewhere that database administrators cannot change. The proofs are stored in the same database, so someone with full access could delete them together with the newest entries. To find out, compare a saved `Newest entry` with the current history:

```
pnpm verify-history 12:ab34…
```

### Whom the app trusts

Anyone can run a timestamp service with a well-known name, so only the fingerprint of its certificate counts. Once a certificate is trusted, timestamps with any other are refused, and stored ones are reported as "unexpected signer". Services change their certificate every few years. Test and trust the new one then, and keep the old one, because it belongs to the earlier proofs.

Every change on the **Settings** page becomes a history entry with the name of the admin. Approvers see the trusted certificates and the changes on the **Integrity** page.

**Values in `.env` win over the page,** each on its own:

| Setting in `.env` | Instead of |
|---|---|
| `TIMESTAMP_URL` | The address of the provider |
| `TIMESTAMP_CERTIFICATES` | The trusted certificates, as SHA-256 fingerprints separated by commas |
| `EVIDENCE_CERTIFICATE_FILE` | The certificate from your CA (see below) |

**Use `TIMESTAMP_CERTIFICATES` for the strongest protection.** Someone with full access to the database could rewrite the history, trust a certificate of their own and replace the proofs, and everything would look confirmed. They cannot do that if the list is in `.env`, on a server that they do not control. Both commands print the trusted certificates and where they are set, so saved output shows it too.

## Evidence packages (optional)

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

### With a certificate from your company's CA (optional)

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

## Laws and standards

The registry can support work on the EU AI Act, ISO/IEC 27037 and NIST SP 800-86, but it does not make anything compliant, and this is not legal advice.

Articles 19 and 26 of the EU AI Act ask for logs of high-risk systems to be kept for at least six months. Those logs come from the system that uses the model. This app does not store them, but each card can say where they are and for how long they are kept.
