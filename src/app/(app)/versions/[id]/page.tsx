import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { nameOf } from "@/components/findings-list";
import { Markdown } from "@/components/markdown";
import { StatusBadge } from "@/components/status-badge";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { VulnerabilityNotice } from "@/components/vulnerability-notice";
import { WorkflowButtons } from "@/components/workflow-buttons";
import { getDb } from "@/db/client";
import { SECTIONS } from "@/domain/card";
import type { Details } from "@/domain/details";
import { ACTIONS, can, canManage, effectiveStatus, type Status } from "@/domain/lifecycle";
import { findingsMark, isOpen } from "@/domain/vulnerabilities/findings-mark";
import { EXPORT_FORMATS } from "@/exports/formats";
import { requireActor } from "@/lib/actor";
import { evidenceStatus, type EvidenceStatus } from "@/lib/evidence-key";
import { formatDate, formatDateTime, todayUtc } from "@/lib/dates";
import { detailRows } from "@/lib/detail-rows";
import { ORIGIN_LABELS, RISK_LABELS } from "@/lib/labels";
import { versionTitle } from "@/lib/page-titles";
import { orNotFound } from "@/lib/pages";
import { summaryOptions } from "@/lib/summary-options";
import { listFindings, summaryFor } from "@/services/finding-queries";
import { factsOf, getVersion, type VersionDetail } from "@/services/registry";

export async function generateMetadata({ params }: PageProps<"/versions/[id]">): Promise<Metadata> {
  await requireActor();
  return { title: await versionTitle((await params).id) };
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Facts({ version }: { version: VersionDetail }) {
  const { model } = version;
  return (
    <dl data-testid="facts" className="grid grid-cols-2 gap-4 rounded-lg border bg-card p-4 md:grid-cols-4">
      <Fact label="Risk">{RISK_LABELS[version.risk]}</Fact>
      <Fact label="Owner">{model.ownerName}</Fact>
      <Fact label="Origin">{ORIGIN_LABELS[model.origin]}</Fact>
      {model.provider && <Fact label="Provider">{model.provider}</Fact>}
      {version.approverName && <Fact label="Approved by">{version.approverName}</Fact>}
      {version.approvedAt && <Fact label="Approved on">{formatDateTime(version.approvedAt)}</Fact>}
      {version.expiresOn && <Fact label="Valid until (review due)">{formatDate(version.expiresOn)}</Fact>}
    </dl>
  );
}

function ModelDetails({ details }: { details: Details }) {
  const rows = detailRows(details);
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="details" className="flex max-w-3xl flex-col gap-2">
      <h2 id="details" className="text-lg font-semibold">
        Model details
      </h2>
      <dl className="flex flex-col gap-3">
        {rows.map(([key, label, value]) => (
          <Fact key={key} label={label}>
            <span className="wrap-anywhere whitespace-pre-wrap">{value}</span>
          </Fact>
        ))}
      </dl>
    </section>
  );
}

/** What a reader must know before using the model. */
function UsageNotice({ status, conditions }: { status: Status; conditions: string | null }) {
  return (
    <>
      {status === "expired" && (
        <Alert variant="destructive">
          <AlertTitle>Do not use: approval has expired</AlertTitle>
        </Alert>
      )}
      {status === "retired" && (
        <Alert variant="destructive">
          <AlertTitle>Do not use: this version is retired</AlertTitle>
        </Alert>
      )}
      {conditions && (
        <section aria-labelledby="conditions" className="rounded-lg border-2 border-primary bg-card p-4">
          <h2 id="conditions" className="font-semibold">
            Conditions for use
          </h2>
          <p className="whitespace-pre-wrap">{conditions}</p>
        </section>
      )}
    </>
  );
}

/**
 * Plain links and a plain form, because these addresses return files and not pages.
 * Without `download`, which would save the login page as the file once the session has ended.
 */
function Exports({ versionId, evidence }: { versionId: string; evidence: EvidenceStatus }) {
  return (
    <nav aria-label="Export" className="flex flex-wrap items-center gap-4 text-sm">
      <span className="text-muted-foreground">Export as</span>
      {[...EXPORT_FORMATS].map(([name, { label }]) => (
        <a
          key={name}
          href={`/versions/${versionId}/export/${name}`}
          className="text-primary underline underline-offset-4"
        >
          {label}
        </a>
      ))}
      {evidence.state === "unusable" && <span>No evidence packages at the moment. {evidence.message}</span>}
      {evidence.state === "ready" && (
        <form method="post" action={`/versions/${versionId}/evidence`}>
          <Button type="submit" variant="outline" size="sm">
            Evidence package
          </Button>
        </form>
      )}
    </nav>
  );
}

export default async function VersionPage({ params }: PageProps<"/versions/[id]">) {
  const actor = await requireActor();
  const { id } = await params;
  const [version, facts, findings, vulnerabilities, evidence] = await orNotFound(
    Promise.all([
      getVersion(getDb(), id),
      factsOf(getDb(), id),
      listFindings(getDb(), id),
      summaryFor(getDb(), id, summaryOptions()),
      evidenceStatus(getDb()),
    ]),
  );
  const status = effectiveStatus(version.status, version.expiresOn, todayUtc());
  const isEditable = version.status === "draft" && canManage(actor, version.model.ownerId);
  const isOwnWork = version.status === "in_review" && actor.role === "approver" && !can("approve", actor, facts);

  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">
          <Link href={`/models/${version.model.id}`} className="underline-offset-4 hover:underline">
            {version.model.name}
          </Link>{" "}
          {version.label}
        </h1>
        <StatusBadge status={status} />
        <div className="ml-auto flex gap-2">
          {isEditable && (
            <Button asChild variant="outline">
              <Link href={`/versions/${id}/edit`}>Edit card</Link>
            </Button>
          )}
          <Button asChild variant="outline">
            <Link href={`/versions/${id}/components`}>Components</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/versions/${id}/findings`}>Vulnerabilities</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/versions/${id}/history`}>History</Link>
          </Button>
        </div>
      </header>
      <UsageNotice status={status} conditions={version.conditions} />
      <VulnerabilityNotice summary={vulnerabilities} />
      <Facts version={version} />
      <Exports versionId={id} evidence={evidence} />
      {isOwnWork && <p>You cannot review this version, because you worked on it or own the model.</p>}
      <WorkflowButtons
        versionId={id}
        revision={version.revision}
        seenFindings={findingsMark(findings)}
        openFindings={findings.filter(isOpen).map(nameOf)}
        actions={ACTIONS.filter((action) => can(action, actor, facts))}
      />
      {SECTIONS.map(({ key, title }) => (
        <section key={key} aria-labelledby={key} className="flex max-w-3xl flex-col gap-2">
          <h2 id={key} className="text-lg font-semibold">
            {title}
          </h2>
          {version.card[key].trim() ? (
            <Markdown text={version.card[key]} />
          ) : (
            <p className="text-muted-foreground">Not filled in yet.</p>
          )}
        </section>
      ))}
      <ModelDetails details={version.details} />
    </article>
  );
}
