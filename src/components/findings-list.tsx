import { SelectBox } from "@/components/finding-selection";
import { Pagination } from "@/components/pagination";
import { Badge } from "@/components/ui/badge";
import { isSecureAddress } from "@/domain/details";
import type { FindingStatus } from "@/domain/vulnerabilities/finding";
import { formatDateTime } from "@/lib/dates";
import { ANSWER_LABELS, FINDING_STATUS_LABELS, SEVERITY_LABELS } from "@/lib/labels";
import type { FindingDetail } from "@/services/finding-queries";

const STATUS_STYLES: Readonly<Record<FindingStatus, string>> = {
  open: "border-destructive bg-card text-destructive",
  waiting: "border-notice bg-card text-notice",
  affected: "bg-destructive text-white",
  not_affected: "border-input bg-card text-foreground",
  fixed: "border-input bg-card text-foreground",
  gone: "bg-muted text-muted-foreground",
};

/** Short and unique within a version, for example "CVE-2026-1 in torch 2.5.0". */
export const nameOf = ({ vulnerabilityId, componentName, componentVersion, title }: FindingDetail): string =>
  componentName === null ? title : `${vulnerabilityId} in ${componentName} ${componentVersion}`;

function Links({ finding }: { finding: FindingDetail }) {
  const cve = [finding.vulnerabilityId, ...finding.aliases].find((id) => id && /^CVE-\d{4}-\d{4,}$/.test(id));
  const links = [
    // Addresses come from outside, and others than https could run code or be read on the way.
    ...(isSecureAddress(finding.url) ? [[finding.source ?? "Source", finding.url]] : []),
    ...(cve ? [["EUVD", `https://euvd.enisa.europa.eu/vulnerability/${cve}`]] : []),
  ];
  if (links.length === 0) return null;
  return (
    <p className="flex gap-4 text-sm">
      {links.map(([label, href]) => (
        <a key={label} href={href} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-4">
          {label}
        </a>
      ))}
    </p>
  );
}

function Answers({ finding: { answer, decision, state } }: { finding: FindingDetail }) {
  if (!answer) return null;
  return (
    <div className="border-l-2 pl-3 text-sm wrap-anywhere">
      <p>
        <span className="font-medium">{ANSWER_LABELS[answer.answer]}</span>, answered by {answer.actorName} on{" "}
        {formatDateTime(new Date(answer.at))}
      </p>
      <p className="whitespace-pre-wrap">{answer.reason}</p>
      {decision && (
        <>
          <p className="mt-2">
            {decision.kind === "confirm" ? "Confirmed" : "Refused"} by {decision.actorName} on{" "}
            {formatDateTime(new Date(decision.at))}
          </p>
          {decision.reason && <p className="whitespace-pre-wrap">{decision.reason}</p>}
        </>
      )}
      {state.hasChanged && <p className="mt-2 font-semibold text-destructive">Changed since this answer</p>}
    </div>
  );
}

type SelectId = (finding: FindingDetail) => string | null;

function Finding({ finding, selectId }: { finding: FindingDetail; selectId: SelectId }) {
  const id = selectId(finding);
  const { title, description, vulnerabilityId, aliases, fixedIn, isExploited, isMalicious, severity, state } = finding;
  return (
    <li className="flex gap-3 rounded-lg border bg-card p-4">
      {id && <SelectBox id={id} label={nameOf(finding)} />}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold wrap-anywhere">{vulnerabilityId ?? title}</h3>
          {finding.componentName && (
            <span className="wrap-anywhere">
              in {finding.componentName} {finding.componentVersion}
            </span>
          )}
          <Badge variant="outline">Severity: {SEVERITY_LABELS[severity]}</Badge>
          {isExploited && <Badge className="bg-destructive text-white">Exploited</Badge>}
          {isMalicious && <Badge className="bg-destructive text-white">Malicious package</Badge>}
          <Badge className={STATUS_STYLES[state.status]}>{FINDING_STATUS_LABELS[state.status]}</Badge>
        </div>
        {vulnerabilityId && title !== vulnerabilityId && <p className="wrap-anywhere">{title}</p>}
        {description && <p className="wrap-anywhere whitespace-pre-wrap">{description}</p>}
        {fixedIn.length > 0 && <p className="text-sm wrap-anywhere">Fixed in {fixedIn.join(", ")}</p>}
        {aliases.length > 0 && <p className="text-sm wrap-anywhere text-muted-foreground">Also known as {aliases.join(", ")}</p>}
        {finding.reporterName !== null && (
          <p className="text-sm text-muted-foreground">
            Added by {finding.reporterName} on {formatDateTime(finding.firstSeenAt)}
          </p>
        )}
        <Links finding={finding} />
        <Answers finding={finding} />
      </div>
    </li>
  );
}

type FindingsListProps = Readonly<{
  /** Those of the current page. */
  findings: readonly FindingDetail[];
  total: number;
  pageSize: number;
  page: number;
  hrefOf: (page: number) => string;
  /** What is selected with this finding, or nothing if it cannot be selected. */
  selectId: SelectId;
}>;

export function FindingsList({ findings, total, pageSize, page, hrefOf, selectId }: FindingsListProps) {
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-3">
        {findings.map((finding) => (
          <Finding key={finding.id} finding={finding} selectId={selectId} />
        ))}
      </ul>
      {total > pageSize && (
        <Pagination summary={`${total} findings`} total={total} pageSize={pageSize} page={page} hrefOf={hrefOf} />
      )}
    </div>
  );
}
