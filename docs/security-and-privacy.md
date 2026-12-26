# Security and privacy

For those who decide whether the app may be used: information security, data protection and works councils. To report a problem, see the [security policy](../SECURITY.md).

This describes how the app works. It is not legal advice, and nobody has certified the app.

## Data that leaves your network

Everything in this table is **off until you switch it on**. Without it, the running app contacts nobody.

| Receiver | What it gets | When |
|---|---|---|
| Timestamp service | A SHA-256 hash, or random data for a test | `pnpm anchor-history`; when a package with a certificate is made; when an admin tests or saves a service |
| OpenTimestamps calendars | A hash mixed with a random number | `pnpm anchor-history` |
| OSV.dev | Ecosystem, name and version of public packages | `pnpm check-vulnerabilities` |
| CISA | Nothing. Its public list is downloaded | `pnpm check-vulnerabilities` |

Each of them also sees the address of your server. Names of models, people and your own packages are not sent, as long as the app can recognise your packages. [Vulnerabilities](vulnerabilities.md) explains how to make sure of that.

Pages load nothing from other servers: no fonts, no analytics, no pictures. The usage reports of Next.js and Better Auth are switched off.

Installing and updating is different: `pnpm install` downloads packages from the npm registry, and `pnpm audit` sends it the names and versions of the packages that the app itself is made of. During development, `pnpm dev` also asks the registry for the newest version of Next.js.

## Personal data

| Data | Where | Why |
|---|---|---|
| Name, email address, role | Accounts | Login and responsibility |
| Password | Accounts, only as a hash | Login |
| IP address, browser | Sessions | Login |
| IP address | Counters for login attempts | Protection against guessing |
| Who did what and when | History | Proof of approvals |
| Name of the approver and the owner | All exports. In evidence packages, everyone who appears in the history of the version | Proof of approvals |
| Who answered and confirmed serious findings | PDF, Markdown and JSON exports, evidence packages | Proof of the assessment |
| What people write into cards, reasons and conditions | Models and history | Documentation |

**The history cannot be erased.** This is what makes it a proof, but it also applies to personal data in it. Before you start:

- Decide with your data protection officer on which legal basis and for how long you keep the history.
- Ask people to write no personal data into reasons and conditions, and to name teams instead of persons as contacts.
- Remember that evidence packages contain names, and leave the company with the auditor.
- The history shows who worked when. In Germany, the works council may have a say.

There is no function that exports or deletes everything about one person.

## Protection

**Access**
- Every page and action checks the signed-in user and their role again, in the database. A deactivated account stops working at once.
- There is no public registration, no default password and no "log in as".
- Sessions end after 12 hours. Changing a password ends all sessions.
- Login attempts are limited.

**Separation of duties**
- Nobody can approve their own work, and admins can never approve.
- The same rules are checked again afterwards, from the history alone.

**Tampering**
- The app's database account can only read and add history entries. Triggers refuse changes, also by the owner account.
- Each entry contains the hash of the one before. Outside proofs make it visible if someone recalculates the whole chain.
- An approval is about the exact card, component list and open findings that the approver saw.

**Browser and input**
- A strict content security policy with a new nonce for each request. Other websites cannot embed the app.
- All input is checked on the server. HTML in cards is not interpreted, and links to pictures are not loaded.
- Characters that hide or reverse text are removed from names.
- Files and answers from outside services are limited in size and time, and treated as untrusted.

**Operation**
- Secrets are only in `.env` and in the key file. Error messages name a setting, never its value.
- Logs contain no messages of errors, because these can include personal data.
- `pnpm audit` finds known problems in the app's own packages.

## What you have to do

- [ ] HTTPS and a reverse proxy, as described in [Operations](operations.md#run-in-production)
- [ ] Rights for `.env` and the signing key, for the app's account only
- [ ] Encrypted disks and backups, because the app does not encrypt the database itself
- [ ] Separate persons for the database and for approvals
- [ ] Outside proofs, with their output saved where database administrators cannot change it
- [ ] `TIMESTAMP_CERTIFICATES` in `.env`, if you need the strongest protection
- [ ] A person who installs security updates

## Risks that remain

- **An admin can set someone's password** and then sign in as them. The history shows that the password was set. Only single sign-on removes this risk, and the app does not have it yet.
- **There is no second factor** for the login.
- **An admin can make the server contact any web address,** also inside your network, by testing it as a timestamp service. This is intended, because companies can have their own service. The app follows no redirects. It only shows whether the address answered, and the names in the certificate of a real timestamp. If this is too much, limit the outgoing connections of the server.
- **Whoever controls the server** controls the app, including the signing key.
- **Whoever controls the database** can read everything, and can destroy data. Changes become visible, but are not prevented.

[Known limits](known-limits.md) lists the rest.
