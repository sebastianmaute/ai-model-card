# Auditor guide

You received a file that ends in `.evidence.json`. It is an evidence package of the Model Card Registry: one version of a model, with its approval and complete history. This guide shows how to check it on your own computer, without the registry and without a connection.

## What you need

- **Node.js 22 or later**, from [nodejs.org](https://nodejs.org).
- **The tool** `verify-evidence.mjs`, from the operator of the registry. If you want to be independent of them, build it yourself from the source code: `pnpm install`, then `pnpm build:tool`.
- **One way to know who signed:** either the fingerprint of the registry's key, or the certificate of the company's CA together with the signer's name.
- **Recommended:** the fingerprint of the timestamp service's certificate. Compare it with the one that the service publishes.

Get the fingerprints **in another way than the package**, for example by phone. Whoever forges a package could also send you a matching fingerprint.

## Check the package

With a fingerprint:

```
node verify-evidence.mjs FILE --key FINGERPRINT --timestamp-cert FINGERPRINT
```

With a certificate:

```
node verify-evidence.mjs FILE --ca CA.pem --signer "Model Card Registry" --timestamp-cert FINGERPRINT
```

You can repeat `--timestamp-cert`, because services change their certificate from time to time.

| Exit code | Last line | Meaning |
|---|---|---|
| 0 | All checks passed. Please read the notes. | The package is genuine. The notes contain what you have to judge yourself |
| 1 | Do not rely on this package. | At least one check failed, or the tool could not read a file |
| 2 | The package fits together, but anyone could have signed it. | You did not say who should have signed |

## Read the result

Each line starts with `OK`, `FAILED` or `NOTE`. **Read the notes:** they contain facts that no tool can judge, such as an approval that has expired since.

| The tool checks | So you know |
|---|---|
| The signature | The package was not changed after the registry issued it |
| The place of each entry in the chain | No included entry was changed without changing the whole chain |
| The rules | According to the included entries, nobody decided about a version that they had worked on |
| Card, status and approval against the history | The approval applies to exactly this card |
| The component list | It is the one that belongs to the approved card |
| Timestamps | The history already existed at that time, according to an independent service |

## Compare the model file

If the package names a SHA-256 hash of the model file, compare it with the file that is really used:

```
Get-FileHash FILE          (Windows PowerShell)
sha256sum FILE             (Linux)
```

If the hashes differ, the approval is about another file. If the package names none, it cannot show which file was approved.

## If a check fails

| Message | Possible reason |
|---|---|
| It was signed with another key | A wrong fingerprint, a replaced key, or a forgery. Ask the operator |
| Entry … has no timestamp from an expected certificate | The package was downloaded right after the approval: ask for a new one the next day. Or the registry uses no timestamp service, or another one: ask the operator |
| This is not an evidence package | A wrong or damaged file, or a tool that is older than the package |
| Any other | Treat the package as unreliable, and ask the operator for an explanation |

## What it does not prove

- **That the content of the card is true.** It shows what was approved, not whether that was right.
- **Who sat at the keyboard.** The registry signs, not the approver.
- **That the certificate was not revoked.** The tool works offline and says so.
- **That there are no other entries about this version.** Other entries are only included as hashes, so this is a statement of the registry.
- **What happened later.** Ask for the current status.

The [reference](reference.md#evidence-package) describes the format, if you want to write a tool of your own.
