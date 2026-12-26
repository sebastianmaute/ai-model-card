# Model Card Registry

An internal web app that documents AI and machine learning models as model cards, and shows which versions are approved for use.

![The registry: a table of approved models with version, owner, risk, conditions and review date](docs/images/registry.png)

- **Model cards** with seven sections (purpose, out-of-scope uses, training data, evaluation, limitations, risks, contacts) and optional details such as licence, datasets and file hash.
- **Approval** by someone who did not work on the version. Every approval has an expiry date and can have conditions.
- **History** that can only be added to. A hash chain makes later changes visible.
- **Exports** as PDF, Markdown, JSON, and as an AI bill of materials in CycloneDX 1.6 and SPDX 3.0.
- **Known vulnerabilities** in the software that a version runs with, what the owner says about them, and who confirmed it.
- **Evidence packages** that an auditor can check without this app.

![A model card: status, risk, owner, approval, exports and the sections of the card](docs/images/model-card.png)

The models and people in the pictures are invented.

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

The admin adds everyone else on the **Users** page. Before others use the app, read [Operations](docs/operations.md): it needs HTTPS and a reverse proxy.

## Roles

| Role | Can do |
|---|---|
| Viewer | Read and export everything |
| Model owner | Also create models, edit and submit their own |
| Approver | Read, and approve or reject what they did not work on, and confirm answers about vulnerabilities |
| Admin | Manage users, settings and all models, but never approve |

## Commands

| Command | Effect |
|---|---|
| `pnpm dev` | Starts the app for development |
| `pnpm build`, `pnpm start` | Build and start the app for production |
| `pnpm verify-history` | Checks that the history is complete and unchanged |
| `pnpm anchor-history` | Gets an outside proof for the history. Run it daily |
| `pnpm check-vulnerabilities` | Asks OSV and CISA about known vulnerabilities. Run it daily |
| `pnpm check` | Lint, types, unit and integration tests |

[Reference](docs/reference.md) lists all commands and settings.

## Documentation

| If you want to … | Read |
|---|---|
| document, review or look up models | [User guide](docs/user-guide.md) |
| run, update and back up the app | [Operations](docs/operations.md) |
| switch on the vulnerability check | [Vulnerabilities](docs/vulnerabilities.md) |
| prove that the history is genuine | [Evidence](docs/evidence.md) |
| check an evidence package that you received | [Auditor guide](docs/auditor-guide.md) |
| judge security and data protection | [Security and privacy](docs/security-and-privacy.md) |
| know what the app cannot do | [Known limits](docs/known-limits.md) |
| look up settings, commands, formats and limits | [Reference](docs/reference.md) |
| understand how it is built | [Architecture](docs/architecture.md) and [codemaps](docs/codemaps/README.md) |
| change it for your organisation | [Adapting](docs/adapting.md) |
| work on the code | [Contributing](CONTRIBUTING.md) |
| report a security problem | [Security policy](SECURITY.md) |
| see what changed | [Changelog](CHANGELOG.md) |

## Support

If the app is useful to you, you can support it through [GitHub Sponsors](https://github.com/sponsors/sebastianmaute) or [Ko-fi](https://ko-fi.com/sebastianmaute).

## Licence

Copyright © 2026 Sebastian Maute

Licensed under the EUPL, version 1.2. The full text is in [LICENSE](LICENSE).

Some files were adapted from AI PM Cockpit 1.23.1, which has the same licence and copyright holder. They say so in their first line. The font in `assets/` has its own licence next to it.
