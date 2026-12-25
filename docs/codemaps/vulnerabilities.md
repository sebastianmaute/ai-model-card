# Code for vulnerabilities

From the component file to the notice on the page. [Architecture](../architecture.md#how-vulnerabilities-are-checked) shows the way of the data.

## `src/domain/vulnerabilities`

Only `ecosystems.ts`, `finding.ts` and `summary.ts` may be used in the browser. From the others, import types only.

| File | Purpose |
|---|---|
| `component.ts` | A component, its key, and the hash of a list |
| `ecosystems.ts` | Supported ecosystems |
| `finding.ts` | Severities, answers, the state of a finding, and who may answer |
| `findings-mark.ts` | Mark of the open findings that an approver saw |
| `lookup.ts` | What may be sent for a component, or why nothing is |
| `package-names.ts` | Valid names in each ecosystem |
| `summary.ts` | The only place that decides whether a version is clean |

## `src/sbom`

Reads files that anyone may have written.

| File | Purpose |
|---|---|
| `by-hand.ts` | A package that someone typed in |
| `cyclonedx.ts` | CycloneDX files |
| `package-url.ts` | Package addresses (purl) |
| `preview.ts` | What the page shows before saving |
| `read.ts` | Recognises the format, and applies the limits |
| `repositories.ts` | Which addresses are public, and which internal |
| `spdx.ts` | SPDX files |

## `src/sources`

Only used by `pnpm check-vulnerabilities`.

| File | Purpose |
|---|---|
| `advisory.ts` | Reads advisories from OSV |
| `aliases.ts` | Joins advisories about the same vulnerability |
| `kev.ts` | CISA's list of exploited vulnerabilities |
| `osv.ts` | Asks OSV |
| `request.ts` | Requests with repetition after temporary problems |
| `severity.ts` | Severity from words and CVSS |
| `source.ts` | What every source has to offer |

## `src/services`

| File | Purpose |
|---|---|
| `component-rows.ts` | Reads and writes component lists |
| `finding-events.ts` | Writes answers and decisions together with the history |
| `finding-integrity.ts` | Compares findings with the history |
| `finding-queries.ts` | Findings and summaries for pages |
| `finding-rows.ts` | Reads findings, and repeats their state in columns |
| `finding-sync.ts` | Compares stored findings with a new answer |
| `finding-takeover.ts` | Takes answers over from the version before |
| `findings.ts` | Answer, confirm, refuse and add findings |
| `vulnerability-check.ts` | The whole check, for all versions |
