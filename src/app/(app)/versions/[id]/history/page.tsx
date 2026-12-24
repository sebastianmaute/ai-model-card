import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db/client";
import type { AddedSnapshot, AnswerSnapshot, CardSnapshot, CheckSnapshot, EntrySnapshot } from "@/db/schema";
import { SECTIONS } from "@/domain/card";
import { requireActor } from "@/lib/actor";
import { formatDateTime } from "@/lib/dates";
import { detailRows } from "@/lib/detail-rows";
import { ANSWER_LABELS, HISTORY_LABELS, RISK_LABELS, SEVERITY_LABELS } from "@/lib/labels";
import { orNotFound } from "@/lib/pages";
import { versionHistory, type HistoryRow } from "@/services/queries";
import { getVersion } from "@/services/registry";

export const metadata: Metadata = { title: "History" };

function FoundVulnerabilities({ serious }: CheckSnapshot) {
  return (
    <details>
      <summary className="cursor-pointer text-sm text-primary">
        {serious.length} {serious.length === 1 ? "finding" : "findings"}
      </summary>
      <ul className="mt-2 flex flex-col gap-1 rounded-md bg-muted p-3 text-sm wrap-anywhere">
        {serious.map(({ findingId, vulnerabilityId, component, severity, isExploited, isMalicious }) => (
          <li key={findingId}>
            {vulnerabilityId} in {component}: severity {SEVERITY_LABELS[severity]}
            {isExploited && ", exploited"}
            {isMalicious && ", malicious"}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Answers({ events }: AnswerSnapshot) {
  return (
    <details>
      <summary className="cursor-pointer text-sm text-primary">
        {events.length} {events.length === 1 ? "finding" : "findings"}
      </summary>
      <ul className="mt-2 flex flex-col gap-1 rounded-md bg-muted p-3 text-sm wrap-anywhere">
        {events.map(({ id, about, answer }) => (
          <li key={id}>
            {about}
            {answer && `: ${ANSWER_LABELS[answer]}`}
          </li>
        ))}
      </ul>
    </details>
  );
}

function AddedFindings({ added }: AddedSnapshot) {
  return (
    <details>
      <summary className="cursor-pointer text-sm text-primary">
        {added.length} {added.length === 1 ? "finding" : "findings"}
      </summary>
      <ul className="mt-2 flex flex-col gap-1 rounded-md bg-muted p-3 text-sm wrap-anywhere">
        {added.map(({ id, title, severity }) => (
          <li key={id}>
            {title}: severity {SEVERITY_LABELS[severity]}
          </li>
        ))}
      </ul>
    </details>
  );
}

function CardAtThisPoint({ snapshot }: { snapshot: CardSnapshot }) {
  return (
    <details>
      <summary className="cursor-pointer text-sm text-primary">Card at this point</summary>
      <dl className="mt-2 flex flex-col gap-3 rounded-md bg-muted p-3 text-sm">
        <div>
          <dt className="font-semibold">Risk</dt>
          <dd>{RISK_LABELS[snapshot.risk]}</dd>
        </div>
        {SECTIONS.map(({ key, title }) => (
          <div key={key}>
            <dt className="font-semibold">{title}</dt>
            <dd className="wrap-anywhere whitespace-pre-wrap">{snapshot[key]}</dd>
          </div>
        ))}
        {detailRows(snapshot).map(([key, label, value]) => (
          <div key={key}>
            <dt className="font-semibold">{label}</dt>
            <dd className="wrap-anywhere whitespace-pre-wrap">{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function Snapshot({ snapshot }: { snapshot: EntrySnapshot }) {
  if ("serious" in snapshot) return <FoundVulnerabilities serious={snapshot.serious} />;
  if ("events" in snapshot) return <Answers events={snapshot.events} />;
  if ("added" in snapshot) return <AddedFindings added={snapshot.added} />;
  // Changes to accounts are not about versions, so only cards are left.
  return <CardAtThisPoint snapshot={snapshot as CardSnapshot} />;
}

function Entry({ entry }: { entry: HistoryRow }) {
  return (
    <li className="flex flex-col gap-1 rounded-lg border bg-card p-4">
      <p>
        <span className="font-semibold">{HISTORY_LABELS[entry.action]}</span> by {entry.actorName ?? "Command line"}
      </p>
      <p className="text-sm text-muted-foreground">{formatDateTime(entry.at)}</p>
      {entry.reason && <p className="whitespace-pre-wrap">Reason: {entry.reason}</p>}
      {entry.conditions && <p className="whitespace-pre-wrap">Conditions: {entry.conditions}</p>}
      {entry.snapshot && <Snapshot snapshot={entry.snapshot} />}
    </li>
  );
}

export default async function HistoryPage({ params }: PageProps<"/versions/[id]/history">) {
  await requireActor();
  const { id } = await params;
  const [version, entries] = await orNotFound(Promise.all([getVersion(getDb(), id), versionHistory(getDb(), id)]));
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-semibold">
        History of{" "}
        <Link href={`/versions/${id}`} className="underline underline-offset-4">
          {version.model.name} {version.label}
        </Link>
      </h1>
      <ol className="flex flex-col gap-3">
        {entries.map((entry) => (
          <Entry key={entry.id} entry={entry} />
        ))}
      </ol>
    </div>
  );
}
