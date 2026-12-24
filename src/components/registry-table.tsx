import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VulnerabilityNotice } from "@/components/vulnerability-notice";
import { formatDate } from "@/lib/dates";
import { ORIGIN_LABELS, RISK_LABELS } from "@/lib/labels";
import type { RegistryRow } from "@/services/queries";

type RegistryTableProps = Readonly<{
  label: string;
  rows: readonly (RegistryRow & { canDecide?: boolean })[];
}>;

/** Rows with `canDecide: false` say that the reader cannot review them. */
export function RegistryTable({ label, rows }: RegistryTableProps) {
  return (
    <Table aria-label={label}>
      <TableHeader>
        <TableRow>
          {["Model", "Version", "Owner", "Origin", "Risk", "Status", "Conditions", "Vulnerabilities", "Review due"].map((title) => (
            <TableHead key={title}>{title}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.versionId}>
            <TableCell className="min-w-40 font-medium wrap-anywhere whitespace-normal">
              <Link href={`/versions/${row.versionId}`} className="text-primary underline underline-offset-4">
                {row.name}
              </Link>
              {row.canDecide === false && (
                <p className="font-normal text-muted-foreground">You cannot review this version</p>
              )}
            </TableCell>
            <TableCell className="min-w-20 wrap-anywhere whitespace-normal">{row.label}</TableCell>
            <TableCell className="min-w-32 wrap-anywhere whitespace-normal">{row.ownerName}</TableCell>
            <TableCell className="min-w-32 wrap-anywhere whitespace-normal">
              {ORIGIN_LABELS[row.origin]}
              {row.provider && ` (${row.provider})`}
            </TableCell>
            <TableCell>{RISK_LABELS[row.risk]}</TableCell>
            <TableCell>
              <StatusBadge status={row.status} />
            </TableCell>
            <TableCell className="min-w-48 wrap-anywhere whitespace-pre-wrap">{row.conditions}</TableCell>
            <TableCell className="min-w-48 whitespace-normal">
              <VulnerabilityNotice summary={row.vulnerabilities} />
            </TableCell>
            <TableCell>{row.expiresOn && formatDate(row.expiresOn)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
