import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { withPrivateMarked } from "@/domain/vulnerabilities/lookup";
import { exportData } from "@/exports/data";
import { EXPORT_FORMATS } from "@/exports/formats";
import { requireActor } from "@/lib/actor";
import { todayUtc } from "@/lib/dates";
import { downloadHeaders } from "@/lib/download";
import { env } from "@/lib/env";
import { orNotFound } from "@/lib/pages";
import { summaryOptions } from "@/lib/summary-options";
import { listComponents } from "@/services/component-rows";
import { listFindings, summaryFor } from "@/services/finding-queries";
import { getVersion } from "@/services/registry";

type Context = Readonly<{ params: Promise<{ id: string; format: string }> }>;

export async function GET(_request: Request, { params }: Context): Promise<Response> {
  await requireActor();
  const { id, format: name } = await params;
  const format = EXPORT_FORMATS.get(name);
  if (!format) notFound();
  const db = getDb();
  const [version, findings, vulnerabilities] = await orNotFound(
    Promise.all([getVersion(db, id), listFindings(db, id), summaryFor(db, id, summaryOptions())]),
  );
  const components = withPrivateMarked(await listComponents(db, version.id), env().VULNERABILITY_PRIVATE_PACKAGES);
  const data = exportData(version, todayUtc(), { components, findings, vulnerabilities });
  const content = await format.render(data);
  return new Response(typeof content === "string" ? content : new Uint8Array(content), {
    headers: downloadHeaders(`${data.model} ${data.version}`, format.extension, format.contentType),
  });
}
