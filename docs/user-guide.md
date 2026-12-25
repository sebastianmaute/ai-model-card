# User guide

For everyone who looks up, documents or approves models. What you see depends on your role, which is shown on the **Account** page.

- [Terms](#terms)
- [Find a model](#find-a-model)
- [Document a model](#document-a-model) (model owners, admins)
- [Review and approve](#review-and-approve) (approvers)
- [Vulnerabilities](#vulnerabilities)
- [History and exports](#history-and-exports)
- [Your account](#your-account)

## Terms

| Term | Meaning |
|---|---|
| **Model** | For example "Invoice classifier". It has an owner, and is in-house or from a provider |
| **Version** | One state of a model, such as 2.0. Each version has its own card, status and approval |
| **Card** | What people need to know about a version: seven sections and optional details |
| **Conditions** | What an approver asks for when the version is used. They are part of the approval |
| **Finding** | A known vulnerability in software that a version uses, or a problem that someone described |
| **Evidence package** | A signed file with which others can check an approval without this app |

### Status

| Status | Meaning | May it be used? |
|---|---|---|
| Draft | Still being written | No |
| In review | Waits for an approver | No |
| Approved | Approved until the date shown | **Yes, under its conditions** |
| Expired | The date has passed. This happens by itself | No |
| Rejected | An approver said no, with a reason | No |
| Retired | Taken out of use. This is final | No |

An approval is valid through its last day, in UTC.

## Find a model

The **Registry** page first shows approved versions only. Use the filters for status, risk, origin and vulnerabilities, or search for a model, owner or provider. Then click **Apply**.

Before you use a model, look at three things on its page: the status, the **Conditions for use** and the line about vulnerabilities.

## Document a model

1. On the **Registry** page, create a model with its name, first version, origin and risk level. Its name and owner **cannot be changed later**.
2. Click **Edit card** and fill in the sections. You can save an incomplete card at any time.
3. Add the software that the version uses on the **Components** page (optional, see [Vulnerabilities](#vulnerabilities)).
4. Click **Submit for review**. All seven sections need text by then.

| Section | What belongs there |
|---|---|
| Purpose | What the model is for, and who uses it |
| Out-of-scope uses | What it must not be used for |
| Training data | Sources, time span and known gaps. For models from others, "not disclosed by provider" is acceptable |
| Evaluation results | How it was tested, on which data, and the results |
| Limitations | Where it works poorly or not at all |
| Risks and mitigations | What can go wrong, and what reduces the risk |
| Contacts | Who answers questions and handles incidents. Prefer a team address, because the history cannot be erased |

You can format text with [Markdown](https://www.markdownguide.org/basic-syntax/). Pictures are not shown.

Under **Model details**, the SHA-256 hash of the model file is the most useful: it shows exactly which file was approved. To calculate it:

```
Get-FileHash model.safetensors          (Windows PowerShell)
sha256sum model.safetensors             (Linux)
```

### After you have submitted

- To change something, click **Withdraw**. The version becomes a draft again.
- After a rejection, read the reason on the **History** page, click **Reopen as draft**, and submit it again.
- An approved card cannot be changed. Click **New version** on the model's page: it starts with a copy of the newest card and component list. The earlier version stays approved until it expires or someone retires it.
- When a version is no longer used, click **Retire**. This cannot be undone.

If someone else saved the same card while you were typing, the app refuses your save and keeps your text. Copy it, and reload the page.

## Review and approve

The **Review queue** lists versions that wait for a decision, the longest waiting first.

1. Read the whole card, the components and the findings.
2. Click **Approve**, and choose the last day of the approval. Add conditions if needed. Or click **Reject**, and write what has to change.

- **You cannot decide about your own work.** The buttons are missing if you own the model, or created, edited or submitted this version, or answered its findings. Admins never approve.
- **You approve exactly what you saw.** If the card or its open findings changed in the meantime, the app asks you to reload and look again.
- **Open findings do not stop an approval,** but the approval records them permanently.
- Approvers can also retire any approved version.

On the **Integrity** page, you see whether the history is complete and unchanged. If it reports problems, do not rely on the versions named there, and tell whoever runs the app.

## Vulnerabilities

Whether vulnerabilities are checked is decided by whoever runs the app. [Vulnerabilities](vulnerabilities.md) explains how to create a component file, and what leaves the network.

### What the notices mean

| Notice | Meaning |
|---|---|
| No known vulnerabilities according to OSV | Every component was checked in the last three days, and nothing was found |
| No open vulnerabilities | OSV reports some, but all were answered as not affected or fixed |
| … serious findings unanswered | The owner still has to answer |
| … known vulnerabilities | The owner has answered "Affected" |
| … answers wait for confirmation | An approver has to agree |
| … findings changed since their answers | They became worse. Look at the answer again |
| … less serious findings unanswered | They need no answer, but the version is not called clean until they have one |
| … components could not be checked | For these, nobody knows. The **Components** page says why |
| Check out of date, Not checked for vulnerabilities yet, Vulnerability checks are switched off, No components listed | **This is not good news.** Nobody has looked |
| Rejected and retired versions are not checked | They must not be used anyway |

### Answer findings (owners, admins)

Click **Vulnerabilities** on a version. Findings under **Serious findings** need an answer: those that are critical, high, of unknown severity, exploited or malicious.

Select one or more, and click **Answer selected**:

| Answer | When | Needs confirmation |
|---|---|---|
| Affected | It matters here. Say what is being done about it | No |
| Not affected | It cannot be used here. Say why | Yes, if serious |
| Fixed | It was patched without changing the version of the component. Say how | Yes, if serious |

The answer applies to everything that you selected. Answering counts as working on the version, so you cannot approve it afterwards.

After you have created a new version, the page offers to take over answers from the version before. Serious ones must be confirmed again.

### Confirm answers (approvers)

Select the answers that you agree with, and click **Confirm selected**. Otherwise click **Refuse selected**, and say what is missing. You cannot confirm answers for versions that you worked on.

### Problems of the model itself

A prompt injection or a harmful answer is in no database. Click **Add a finding** to describe it. It cannot be changed or deleted afterwards.

## History and exports

The **History** page of a version shows who did what and when, with reasons and conditions. Nothing can be removed from it.

| Export | Useful for |
|---|---|
| PDF | Reading, printing and filing |
| Markdown | Wikis and repositories |
| JSON | Your own programs |
| CycloneDX, SPDX | Tools for software and AI bills of materials |
| Evidence package | Auditors. Only if it is switched on. Each download is recorded in the history |

An export shows the moment when it was made. A later withdrawal or expiry is only visible in the app.

## Your account

Change your password on the **Account** page. It needs at least 12 characters, and the change signs you out everywhere. A session ends after 12 hours. If you have forgotten your password, ask an admin.
