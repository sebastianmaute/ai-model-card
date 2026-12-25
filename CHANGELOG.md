# Changelog

What changed for people who use or run the Model Card Registry. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the numbers follow [Semantic Versioning](https://semver.org/):

- **Major** (2.0.0): something that worked before needs your attention. Examples: a setting was renamed or removed, exports have another structure, or an older check tool cannot read new evidence packages.
- **Minor** (1.1.0): new functions. The usual update steps are enough, including `pnpm db:migrate`.
- **Patch** (1.0.1): only corrections.

Before 1.0.0, a minor version can also contain changes that need your attention. They are then marked with **Attention**.

## [0.1.0] - not released yet

### Added

- **Registry:** model cards with versions, review and approval by a second person, expiry dates, roles, and a history of every change.
- **Exports:** PDF, Markdown, JSON, CycloneDX and SPDX 3.0.
- **Proofs:** a history in which every change is noticed, timestamps from outside services, optional anchoring in the Bitcoin blockchain, and signed evidence packages with a tool that checks them offline.
- **Certificates:** evidence packages can be signed with a certificate from your company's CA.
- **Vulnerabilities:** component lists for each version, a daily check with OSV and CISA, and answers that a second person confirms.
- **Settings page:** admins choose the timestamp service and the trusted certificates in the app.
- **Version number:** signed-in users see it at the bottom of every page.
- **Documents:** guides for users, operators, auditors and developers, in `docs`.
