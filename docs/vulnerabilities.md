# Check for known vulnerabilities

This check is optional and off by default. The [user guide](user-guide.md#vulnerabilities) explains how to work with the results.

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
