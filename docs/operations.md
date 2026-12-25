# Operations

For whoever installs and runs the app. Install it first as described in the [README](../README.md#set-up).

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

  [Restore a backup](#restore-a-backup) shows the way back.

## Daily commands

| Command | Why daily |
|---|---|
| `pnpm anchor-history` | Outside proofs only cover entries up to the last run. See [Evidence](evidence.md#outside-proofs-optional) |
| `pnpm check-vulnerabilities` | After three days without a complete check, pages say "Check out of date". See [Vulnerabilities](vulnerabilities.md) |

Run them in this order, from the project folder, with an account that can read `.env`. Neither runs by itself. Both exit with 1 if something failed. `anchor-history` also does so if the history has problems. **Make sure that someone hears about it**, because nobody looks into a log file every day. `check-vulnerabilities` exits with 0 even if OSV refused single packages: it names them, and they count as not checked.

**Windows Task Scheduler:** create one task for each command, with the project folder in **Start in**:

| Field | Value |
|---|---|
| Program | `cmd` |
| Arguments | `/c "pnpm anchor-history >> D:\proofs\anchor.log 2>&1"` |

The folder for the log must exist. Task Scheduler sends no messages: a failure only appears as `0x1` under **Last Run Result**. Let your monitoring watch this value, or look at it regularly.

**Linux (cron):**

```
PATH=/usr/local/bin:/usr/bin:/bin
MAILTO=admin@example.com
15 3 * * * (cd /srv/model-card && pnpm anchor-history) >> /var/log/model-card/anchor.log 2>&1 || echo "anchor-history failed. See anchor.log."
45 3 * * * (cd /srv/model-card && pnpm check-vulnerabilities) >> /var/log/model-card/check.log 2>&1 || echo "check-vulnerabilities failed. See check.log."
```

Cron sends an email with the text after `echo`, but only if the server can send emails. `PATH` must contain the folders of `node` and `pnpm` (`which node pnpm` shows them), and the folder for the logs must exist.

Keep the output of `anchor-history` somewhere that database administrators cannot change. [Evidence](evidence.md#outside-proofs-optional) explains why.

## Restore a backup

A backup brings back **everything** as it was: also old passwords, roles, settings and approvals. Steps 7 and 8 correct this, so do not leave them out.

1. Stop the app, and pause both daily commands until step 8 is done.
2. **On the same server,** keep the present database under another name until everything works again:

   ```
   psql -U postgres -c "ALTER DATABASE modelcard RENAME TO modelcard_old"
   ```

3. Get the version of the app that belongs to the backup, and choose the right `.env` and signing key:
   - **On the same server,** keep the present ones. The saved ones could contain a password or key that was replaced for safety, or lack names of private packages, which would then be sent to OSV. If an update failed before, remove `DATABASE_OWNER_URL` from it.
   - **On a new server, or if they are lost,** use the saved ones. Then think about what has changed since the backup, above all `VULNERABILITY_PRIVATE_PACKAGES`, passwords and the signing key. A new server also needs the programs named [in the README](../README.md#set-up), with a PostgreSQL that is not older than the one of the backup, and everything from [Run in production](#run-in-production). Check the server name in `DATABASE_URL` and the path in `EVIDENCE_KEY_FILE`.
4. Create an empty database, and fill it from the backup. The first command asks for a password for each account. For `modelcard_app`, enter the one from `DATABASE_URL` in `.env` (with the real characters in place of percent codes such as `%40`). For `modelcard_owner`, you can choose a new one. The last command removes a right that only the tests need.

   ```
   psql -U postgres -f scripts/setup-db.sql
   pg_restore -U postgres -d modelcard modelcard.dump
   psql -U postgres -c "ALTER ROLE modelcard_owner NOCREATEDB"
   ```

5. **Sign everyone out,** because the backup also contains old sessions:

   ```
   psql -U postgres -d modelcard -c "DELETE FROM sessions"
   ```

6. Prepare the app, and check the history:

   ```
   pnpm install --frozen-lockfile
   pnpm build
   pnpm verify-history
   ```

   Entries from after the backup are missing. Note the number of entries that the last command prints.

7. Find out what was undone. If you still have the database from before, this writes every change since the backup to `changes.txt`. Put the number from step 6 in place of `123`:

   ```
   psql -U postgres -d modelcard_old -x -v since=123 -o changes.txt -f scripts/changes-since.sql
   ```

   `reason` and `details` say what was changed. The file contains personal data: delete it after step 8. If you do not have the database, ask those responsible what has changed.

8. Repeat what matters for safety, in this order:
   - **Start the app** with `pnpm start`, but let only admins, approvers and the owners concerned in at first, for example with `allow` and `deny` in nginx. The passwords from the time of the backup are valid. If no admin can sign in, run `pnpm create-admin` with an email address that has no account yet.
   - **Correct the accounts and settings** with the first table. If you do not have the database from before, give everyone a new password, because nobody knows which ones were changed for safety.
   - **Run `pnpm check-vulnerabilities`** when private packages in `.env` are up to date. Findings that are newer than the backup only appear then.
   - **Correct the versions** with the second table. For each person, version and finding, the **last** row counts.

   | Accounts and settings | What to do |
   |---|---|
   | `create_user` | Add the person again |
   | `update_user` | Set the role again, and deactivate the person if `isActive` is `false` |
   | `change_password`, `reset_password` | Set a new password. The old one works again |
   | `change_settings` | Correct the timestamp service, trusted certificates and signing certificate on the **Settings** page |

   | Versions | What to do |
   |---|---|
   | `retire` | Retire the version again, with the same reason. If it is in review, have an approver reject it instead. If it is a draft or rejected, tell the owner not to submit it |
   | `reject` | Reject the version again, with the same reason. If it is a draft, tell the owner why it was rejected |
   | `add_finding` | Add the finding again. An approver can do this. Until then, the version **looks safer than it is** |
   | `answer_findings` | Have the owner give the answer again, unless it was refused later. If the app asks for a confirmation, an approver decides. If this has to wait and the answer was "affected", retire the version |
   | `confirm_answers` | Have an approver confirm the answer, if it is waiting |
   | `refuse_answers` | If the answer is waiting again, **refuse it again**, with the same reason. Otherwise do not repeat it |

   A rejected version accepts findings and answers only after its owner has reopened it. Then tell the owners which other work is lost, open the app for everyone, and switch the daily commands on again. On a new server, set them up first.

9. When everything has worked for a while, delete the database from before. It contains personal data, and the next restore needs its name. **This cannot be undone,** so first save it with `pg_dump` in a protected place if you may still need its history as evidence:

   ```
   psql -U postgres -c "DROP DATABASE modelcard_old"
   ```

## Accounts

- Admins add people on the **Users** page and tell them the first password. The app sends no emails.
- People who leave are **deactivated**, not deleted, because the history refers to them. This signs them out at once.
- If someone forgets their password, an admin sets a new one. The history records it.
- If no admin can sign in any more, create another one on the server with `pnpm create-admin`.
- A person has exactly one role. Someone who owns models and also approves those of others needs two accounts, and the app then cannot tell that they are the same person. Avoid this.

## Replace the signing key

Do this if the key may have been read by someone else, or if your rules ask for it.

1. Set `EVIDENCE_KEY_FILE` to a **new** path. The command never overwrites a key.
2. Run `pnpm create-signing-key`, and restart the app.
3. If you use a certificate, get a new one for the new key. Until then, no packages can be made.
4. Give auditors the new fingerprint. Older packages still need the old one. If someone else had the old key, tell auditors since when it must not be trusted.

## Update

1. Note your version, which signed-in users see at the bottom of every page. Back up the database, `.env` and the signing key as above.
2. Stop the app. `pnpm build` replaces files that a running app needs, and an old app may not fit the new tables.
3. Get the new version. Read in its [CHANGELOG.md](../CHANGELOG.md) what changed since yours, and compare `.env.example` with your `.env` for new settings.
4. Set `DATABASE_OWNER_URL`, and run:

   ```
   pnpm install --frozen-lockfile
   pnpm db:migrate
   pnpm build
   ```

5. Remove `DATABASE_OWNER_URL` again, and start the app with `pnpm start`.
6. Run `pnpm verify-history`, and compare the result with output that you saved before. If you use evidence packages, also run `pnpm build:tool` and give auditors the new file.
7. If the vulnerability check is switched on, look for your own packages on the **Components** pages. The app now recognises more private repositories, but only in files uploaded from now on. Add patterns for the others to `VULNERABILITY_PRIVATE_PACKAGES`, which also apply to saved lists.

If something goes wrong, [restore the backup](#restore-a-backup) together with the old version.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Invalid environment settings" at the start | The message names the setting in `.env` that is wrong, but not its value |
| Login works, but every form is refused | The proxy does not pass on the public host name. See [Run in production](#run-in-production) |
| "No evidence packages at the moment" | The text after it gives the reason, such as an expired certificate or an unreadable key file |
| "The timestamp was signed with an unexpected certificate" | The service has changed its certificate. Compare the new fingerprint with the one it publishes, and trust it on the **Settings** page. Keep the old one |
| "The clock of the timestamp service differs too much from ours" | Correct the server's clock. More than 10 minutes are refused |
| "Some history entries are dated later than now" | The server's clock was wrong earlier. The message says when timestamps are possible again |
| "The clock of the timestamp service is behind" | Run the command again later. If it happens often, compare the server's clock with another one |
| "Another check is running" | Wait until the other `pnpm check-vulnerabilities` has ended |
| "Nothing was changed. Earlier findings stay as they are." | OSV or CISA did not answer completely. Run the command again later |
| `verify-history` or **Integrity** reports problems | Someone may have changed the database directly. Do not repair anything yet: save the output and a backup, and find out who had access |
| "Entry … from the saved output is missing" | Entries were removed, or an older backup was restored. After a planned restore, this is expected |

Logs contain the place of an error but never its message, because that could include personal data or card text.
