import type { Metadata } from "next";
import Link from "next/link";
import { ComponentUpload, PackageForm, RemoveButton } from "@/components/component-form";
import { Pagination, pageOf } from "@/components/pagination";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import { canManage } from "@/domain/lifecycle";
import { ECOSYSTEMS } from "@/domain/vulnerabilities/ecosystems";
import { requireActor } from "@/lib/actor";
import { formatDateTime } from "@/lib/dates";
import { env } from "@/lib/env";
import { SKIP_LABELS } from "@/lib/labels";
import { versionTitle } from "@/lib/page-titles";
import { orNotFound } from "@/lib/pages";
import { listComponents, type StoredComponent } from "@/services/component-rows";
import { getVersion, type VersionDetail } from "@/services/registry";

export async function generateMetadata({ params }: PageProps<"/versions/[id]/components">): Promise<Metadata> {
  await requireActor();
  return { title: await versionTitle((await params).id, (name) => `Components of ${name}`) };
}

const PAGE_SIZE = 100;
const KINDS: Readonly<Record<string, string>> = ECOSYSTEMS;

function checkOf({ skipReason, checkedAt }: StoredComponent): string {
  if (skipReason) return `Not checked: ${SKIP_LABELS[skipReason]}`;
  return checkedAt ? "Checked" : "Not checked yet";
}

type TableProps = Readonly<{ version: VersionDetail; components: readonly StoredComponent[]; isEditable: boolean }>;

function ComponentTable({ version, components, isEditable }: TableProps) {
  const titles = ["Kind", "Name", "Version", "Linux release", "Vulnerability check", ...(isEditable ? ["Change"] : [])];
  return (
    <Table aria-label="Components">
      <TableHeader>
        <TableRow>
          {titles.map((title) => (
            <TableHead key={title}>{title}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {components.map((component) => (
          <TableRow key={component.key}>
            <TableCell>{(KINDS[component.type] ?? component.type) || "Unknown"}</TableCell>
            <TableCell className="min-w-40 whitespace-normal wrap-anywhere">{component.name}</TableCell>
            <TableCell className="whitespace-normal wrap-anywhere">{component.version}</TableCell>
            <TableCell>{component.release}</TableCell>
            <TableCell className="whitespace-normal">{checkOf(component)}</TableCell>
            {isEditable && (
              <TableCell>
                <RemoveButton
                  versionId={version.id}
                  revision={version.revision}
                  packageKey={component.key}
                  label={`${component.name} ${component.version}`}
                />
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Editor({ version }: { version: VersionDetail }) {
  const { id, revision } = version;
  return (
    <>
      <section aria-labelledby="upload" className="flex flex-col gap-4">
        <h2 id="upload" className="text-lg font-semibold">
          Upload a list
        </h2>
        <ComponentUpload versionId={id} revision={revision} isChecked={env().VULNERABILITY_SOURCE !== "off"} />
      </section>
      <section aria-labelledby="add" className="flex flex-col gap-4">
        <h2 id="add" className="text-lg font-semibold">
          Add one package
        </h2>
        <PackageForm versionId={id} revision={revision} />
      </section>
    </>
  );
}

export default async function ComponentsPage({ params, searchParams }: PageProps<"/versions/[id]/components">) {
  const actor = await requireActor();
  const { id } = await params;
  const version = await orNotFound(getVersion(getDb(), id));
  const components = await listComponents(getDb(), id);
  const total = components.length;
  const page = pageOf((await searchParams).page, total, PAGE_SIZE);
  const isEditable = version.status === "draft" && canManage(actor, version.model.ownerId);
  const { componentFile: file } = version;
  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">
          Components of{" "}
          <Link href={`/versions/${id}`} className="underline-offset-4 hover:underline">
            {version.model.name} {version.label}
          </Link>
        </h1>
        <p className="text-muted-foreground">The software that this version runs with.</p>
        {file && (
          <p className="wrap-anywhere">
            Last uploaded file: {file.name}, {formatDateTime(new Date(file.uploadedAt))}
          </p>
        )}
      </header>
      {total === 0 ? (
        <p>No components listed, so vulnerabilities are not checked</p>
      ) : (
        <section aria-label="List" className="flex flex-col gap-4">
          <ComponentTable
            version={version}
            components={components.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
            isEditable={isEditable}
          />
          <Pagination
            summary={`${total} ${total === 1 ? "package" : "packages"}`}
            total={total}
            pageSize={PAGE_SIZE}
            page={page}
            hrefOf={(next) => `/versions/${id}/components?page=${next}`}
          />
        </section>
      )}
      {isEditable && <Editor version={version} />}
    </div>
  );
}
