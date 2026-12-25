import type { Metadata } from "next";
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VulnerabilityNotice } from "@/components/vulnerability-notice";
import { getDb } from "@/db/client";
import { canManage } from "@/domain/lifecycle";
import { requireActor } from "@/lib/actor";
import { formatDate, todayUtc } from "@/lib/dates";
import { ORIGIN_LABELS, RISK_LABELS } from "@/lib/labels";
import { modelTitle } from "@/lib/page-titles";
import { orNotFound } from "@/lib/pages";
import { summaryOptions } from "@/lib/summary-options";
import { getModel, type RegistryRow } from "@/services/queries";
import { NewVersionDialog } from "./new-version-dialog";

export async function generateMetadata({ params }: PageProps<"/models/[id]">): Promise<Metadata> {
  await requireActor();
  return { title: await modelTitle((await params).id) };
}

function VersionTable({ versions }: { versions: readonly RegistryRow[] }) {
  return (
    <Table aria-label="Versions">
      <TableHeader>
        <TableRow>
          <TableHead>Version</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Conditions</TableHead>
          <TableHead>Vulnerabilities</TableHead>
          <TableHead>Risk</TableHead>
          <TableHead>Review due</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {versions.map((version) => (
          <TableRow key={version.versionId}>
            <TableCell className="min-w-20 wrap-anywhere whitespace-normal">
              <Link href={`/versions/${version.versionId}`} className="text-primary underline underline-offset-4">
                {version.label}
              </Link>
            </TableCell>
            <TableCell>
              <StatusBadge status={version.status} />
            </TableCell>
            <TableCell className="min-w-48 wrap-anywhere whitespace-pre-wrap">{version.conditions}</TableCell>
            <TableCell className="min-w-48 whitespace-normal">
              <VulnerabilityNotice summary={version.vulnerabilities} />
            </TableCell>
            <TableCell>{RISK_LABELS[version.risk]}</TableCell>
            <TableCell>{version.expiresOn && formatDate(version.expiresOn)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default async function ModelPage({ params }: PageProps<"/models/[id]">) {
  const actor = await requireActor();
  const { id } = await params;
  const model = await orNotFound(getModel(getDb(), id, todayUtc(), summaryOptions()));
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{model.name}</h1>
        {canManage(actor, model.ownerId) && <NewVersionDialog modelId={model.id} />}
      </div>
      <p className="text-muted-foreground">
        {ORIGIN_LABELS[model.origin]}
        {model.provider && ` from ${model.provider}`}, owned by {model.ownerName}
      </p>
      <VersionTable versions={model.versions} />
    </div>
  );
}
