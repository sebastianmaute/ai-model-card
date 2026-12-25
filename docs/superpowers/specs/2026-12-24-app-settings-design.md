# Settings for Timestamps and Certificates: Design

Status: approved by the user on 2026-12-24 in the conversation. Items marked **(call)** were decided while writing this up. Items marked **(added after review)** came from the review on the same day, and the user approved them too. Extends the [Model Card Registry design](2026-12-24-model-registry-design.md), whose rules stay in force.

## Intent

The user wants the timestamp provider and the CA to be configurable in the app. Today both are in `.env`, so changing the provider or adding a certificate needs access to the server.

## Goals

- An admin can choose a timestamp provider, after seeing who really signs its timestamps.
- An admin can get a certificate from the company's CA for the signing key without using `openssl`.
- Everyone who checks the history can see who changed these settings, when, and to what.

## Non-goals

- Settings for blockchain proofs, vulnerability checks, the database or login: they stay in `.env`.
- Creating, uploading, downloading or replacing the signing key in the app.
- Requesting certificates from a CA automatically (ACME, SCEP), or checking whether one was revoked.

## Anti-goals

- The private key leaves its file, or appears in the app, database, history or logs.
- A list of trusted certificates that someone with access to the database can change unnoticed.
- A provider that is saved although nobody has seen whom it is.

## Approaches

| Approach | Trade-off |
|---|---|
| **A. The newest history entry is the setting (picked)** | No new table, and nothing that could differ from the history. Every change is protected by the hash chain and outside proofs. Reading needs one query with an index |
| B. A settings table plus a history entry | The usual way, but the integrity check would have to compare both |
| C. The app writes `.env` | Needs write access to its own configuration, including passwords, and a restart |

The user approved what the page does and that `.env` wins. How it is stored is a **(call)**.

## Behaviour

### Settings page

- Only admins see it, and it is linked in the navigation. It shows the current values, where each comes from, and the latest 100 changes.
- **Values in `.env` win**, for each setting separately: `TIMESTAMP_URL`, `TIMESTAMP_CERTIFICATES`, `EVIDENCE_CERTIFICATE_FILE`. The page then shows the value as "Set on the server" and cannot change it. For the file, it shows the certificate's details, not the path **(call)**.
- Changes apply at once, also to `pnpm anchor-history` and `pnpm verify-history`.

### Timestamp provider

- The admin enters an address (`http://` or `https://`) and clicks **Test**. The app requests a real timestamp for random bytes **(call)** and shows: the signer, the issuer, the SHA-256 fingerprint and the expiry date of the signer's certificate. Nothing is saved.
- **Trust and save** sends the address and the fingerprint that was shown. The app asks for another timestamp and saves only if it was signed with the same certificate.
- Saving adds the certificate to the trusted ones. Earlier ones stay, so that earlier proofs remain valid.
- If the provider starts using a new certificate, timestamps from it are refused, as today, until an admin has tested and trusted it.
- If the trusted certificates are set on the server, saving is only possible if the certificate is among them.
- An admin can switch the provider off, and stop trusting a certificate. The page says that proofs signed with it will be reported as "unexpected signer". The last one can only be removed while no provider is set, because new timestamps would then be refused **(call)**. After that, the list is empty and no signer is trusted. This is not the same as never having chosen one, when any signer is accepted and shown as "Signer not checked".
- An admin can also trust a certificate that signed a proof stored earlier, because its provider may not use it any more. Before the first certificate is trusted, the page lists the signers of stored proofs that would then count as unexpected **(added after review)**.
- If only the address is set on the server, an admin can still test it and trust its certificate in the app **(added after review)**.

### Certificate from the CA

- Without a signing key, this part only explains how to create one on the server.
- **Download request** asks for a name (suggestion: "Model Card Registry") and optionally an organisation, and gives a PKCS#10 file signed with the key.
- The admin uploads the answer of the CA: a PEM file with the certificate first, followed by any CAs in between. The app refuses it, with the reason, if it is damaged, belongs to another key, is not valid now, may not sign, is larger than 100 KB or has more than 10 certificates **(call)**.
- **A file that contains a private key is refused** with the advice to treat that key as exposed. Nothing of it is stored or logged **(call)**.
- The page shows name, issuer and expiry date. From 30 days before the end, Settings and Integrity show a warning **(call: both pages)**.
- An admin can remove the certificate. Packages are then signed without one, as before.
- A missing or unreadable key or certificate file on the server never breaks a page. Settings says what is wrong, and packages are not offered.
- If the signing key was replaced and the stored certificate no longer fits, no packages are made, and the message says why.

### History

- One new action, "Settings changed", with the admin's name and the complete new settings: provider address, trusted certificates (fingerprint, signer, issuer, expiry) and certificate chain (all public data).
- Approvers see the trusted certificates and the latest changes on the Integrity page, without being able to change them **(added after review)**.
- The integrity check reports a settings entry by someone who was not an admin at that time.
- Two admins who change something at the same time do not undo each other's change: each save changes only its own part, one after the other.

## Risks

- The web app now contacts an address that an admin chose, also inside the network. Only admins can do this, it only sends a timestamp request, and the page shows only the result of the check, never the answer itself.
- Someone with full access to the database could recalculate the whole chain, trust a certificate of their own and replace the proofs. Everything would then look confirmed. Only `TIMESTAMP_CERTIFICATES` in `.env` or saved output prevents this. Both commands therefore print the trusted certificates and where they are set, and the page and README recommend `.env` for the strongest protection **(added after review)**.

## Done when

- Each rule above has an automated test, including attempts that must be refused and ones by people who are not admins.
- `openssl` accepts the request file, and a certificate issued from it by a test CA can be uploaded and used in a package that the offline tool accepts.
- An installation that only uses `.env` works as before.
- A browser test covers: test and trust a provider, download a request, upload the certificate, download a package.
- README and `.env.example` describe both ways. Coverage is at least 80%.
