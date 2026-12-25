import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { AddFindingDialog, TakeOverForm } from "@/components/finding-forms";
import { FindingSelection } from "@/components/finding-selection";
import { FindingsList, nameOf } from "@/components/findings-list";
import { pageOf } from "@/components/pagination";
import { VulnerabilityNotice } from "@/components/vulnerability-notice";
import { getDb } from "@/db/client";
import {
  answerMark,
  canAnswer,
  canConfirm,
  canReport,
  compareSeverity,
  type FindingStatus,
} from "@/domain/vulnerabilities/finding";
import { requireActor } from "@/lib/actor";
import { formatDateTime } from "@/lib/dates";
import { ANSWER_LABELS, SEVERITY_LABELS } from "@/lib/labels";
import { versionTitle } from "@/lib/page-titles";
import { orNotFound } from "@/lib/pages";
import { summaryOptions } from "@/lib/summary-options";
import { listFindings, summaryFor, type FindingDetail } from "@/services/finding-queries";
import { suggestionsFor, type Suggestions } from "@/services/finding-takeover";
import { MAX_AT_ONCE } from "@/services/findings";
import { factsOf, getVersion } from "@/services/registry";

export async function generateMetadata({ params }: PageProps<"/versions/[id]/findings">): Promise<Metadata> {
  await requireActor();
  return { title: await versionTitle((await params).id, (name) => `Vulnerabilities of ${name}`) };
}

const PAGE_SIZE = 100;

const ORDER: readonly FindingStatus[] = ["open", "waiting", "affected", "not_affected", "fixed", "gone"];
/** What this person can act on comes first. */
const rankOf = ({ state }: FindingDetail, isApprover: boolean): number =>
  isApprover && state.status === "waiting" ? -1 : ORDER.indexOf(state.status);

function ordered(findings: readonly FindingDetail[], isApprover: boolean): FindingDetail[] {
  return findings.toSorted(
    (a, b) =>
      rankOf(a, isApprover) - rankOf(b, isApprover) ||
      Number(b.isExploited) - Number(a.isExploited) ||
      compareSeverity(b.severity, a.severity),
  );
}

type Mode = "answer" | "confirm" | null;

function selectIdFor(mode: Mode) {
  return (finding: FindingDetail): string | null => {
    const { id, state } = finding;
    if (mode === "answer") return state.status === "gone" ? null : id;
    return mode === "confirm" && state.status === "waiting" ? answerMark(finding) : null;
  };
}

function Collapsed({ title, isOpen, children }: { title: string; isOpen: boolean; children: ReactNode }) {
  return (
    <details open={isOpen}>
      <summary className="cursor-pointer text-lg font-semibold">{title}</summary>
      <div className="mt-4">{children}</div>
    </details>
  );
}

function offersOf({ answers, manual }: Suggestions) {
  return [
    ...answers.map(({ answerId, finding, answer, reason }) => ({
      id: answerId,
      kind: "answer" as const,
      title: `${nameOf(finding)}: ${ANSWER_LABELS[answer]}`,
      text: reason,
    })),
    ...manual.map((finding) => ({
      id: finding.id,
      kind: "finding" as const,
      title: `${finding.title}: severity ${SEVERITY_LABELS[finding.severity]}`,
      text: finding.description,
    })),
  ].slice(0, MAX_AT_ONCE);
}

export default async function FindingsPage({ params, searchParams }: PageProps<"/versions/[id]/findings">) {
  const actor = await requireActor();
  const [{ id }, query] = [await params, await searchParams];
  const db = getDb();
  const [version, facts, summary, all] = await orNotFound(
    Promise.all([getVersion(db, id), factsOf(db, id), summaryFor(db, id, summaryOptions()), listFindings(db, id)]),
  );
  const mode: Mode = canAnswer(actor, facts) ? "answer" : canConfirm(actor, facts) ? "confirm" : null;
  const suggestions = mode === "answer" ? await suggestionsFor(db, id) : null;
  const offers = suggestions ? offersOf(suggestions) : [];

  const findings = ordered(all, mode === "confirm");
  const isGone = ({ state }: FindingDetail) => state.status === "gone";
  const selectId = selectIdFor(mode);
  /** One of the three lists. Each has its own page number, so that they do not move each other. */
  const listOf = (name: string, isWanted: (finding: FindingDetail) => boolean) => {
    const wanted = findings.filter(isWanted);
    const page = pageOf(query[name], wanted.length, PAGE_SIZE);
    const shown = wanted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    const hrefOf = (next: number) => `/versions/${id}/findings?${name}=${next}`;
    return { total: wanted.length, pageSize: PAGE_SIZE, page, hrefOf, findings: shown, selectId };
  };
  const serious = listOf("page", (finding) => finding.isSerious && !isGone(finding));
  const others = listOf("other", (finding) => !finding.isSerious && !isGone(finding));
  const gone = listOf("gone", isGone);

  const unanswered = findings.filter(({ state }) => state.needsAnswer).map((finding) => finding.id);
  const waiting = serious.findings.flatMap((finding) => selectId(finding) ?? []);
  const isLimited = unanswered.length > MAX_AT_ONCE;
  const choice =
    mode === "answer"
      ? {
          selectable: findings.flatMap((finding) => selectId(finding) ?? []),
          quickChoice: {
            label: `Select all unanswered serious findings (${isLimited ? `${MAX_AT_ONCE} of ` : ""}${unanswered.length})`,
            ids: unanswered.slice(0, MAX_AT_ONCE),
          },
        }
      : {
          // Only what is on the page, so that nobody confirms answers they have not seen.
          selectable: waiting,
          quickChoice: { label: `Select all waiting answers on this page (${waiting.length})`, ids: waiting },
        };

  const lists = (
    <>
      <section aria-labelledby="serious" className="flex flex-col gap-4">
        <h2 id="serious" className="text-lg font-semibold">
          Serious findings ({serious.total})
        </h2>
        {serious.total === 0 ? <p>None.</p> : <FindingsList {...serious} />}
      </section>
      {others.total > 0 && (
        <Collapsed title={`Other findings (${others.total})`} isOpen={query.other !== undefined}>
          <FindingsList {...others} />
        </Collapsed>
      )}
      {gone.total > 0 && (
        <Collapsed title={`No longer reported (${gone.total})`} isOpen={query.gone !== undefined}>
          <FindingsList {...gone} />
        </Collapsed>
      )}
    </>
  );

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">
          Vulnerabilities of{" "}
          <Link href={`/versions/${id}`} className="underline-offset-4 hover:underline">
            {version.model.name} {version.label}
          </Link>
        </h1>
        <VulnerabilityNotice summary={summary} />
        {summary.checkedAt && (
          <p className="text-sm text-muted-foreground">Last check: {formatDateTime(summary.checkedAt)}</p>
        )}
      </header>
      {canReport(actor, facts) && <AddFindingDialog versionId={id} />}
      {suggestions?.fromVersion && offers.length > 0 && (
        <TakeOverForm versionId={id} fromVersion={suggestions.fromVersion} offers={offers} />
      )}
      {mode && choice.selectable.length > 0 ? (
        <FindingSelection versionId={id} mode={mode} {...choice}>
          {lists}
        </FindingSelection>
      ) : (
        lists
      )}
    </div>
  );
}
