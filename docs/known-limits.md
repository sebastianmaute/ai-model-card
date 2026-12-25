# Known limits

What the app does not do, or cannot know. Read this before you rely on it.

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
