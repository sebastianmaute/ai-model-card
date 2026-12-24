import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { exportData } from "@/exports/data";
import { EXPORT_FORMATS } from "@/exports/formats";
import { requireActor } from "@/lib/actor";
import { todayUtc } from "@/lib/dates";
import { downloadHeaders } from "@/lib/download";
import { orNotFound } from "@/lib/pages";
import { getVersion } from "@/services/registry";

type Context = Readonly<{ params: Promise<{ id: string; format: string }> }>;

export async function GET(_request: Request, { params }: Context): Promise<Response> {
  await requireActor();
  const { id, format: name } = await params;
  const format = EXPORT_FORMATS.get(name);
  if (!format) notFound();
  const data = exportData(await orNotFound(getVersion(getDb(), id)), todayUtc());
  const content = await format.render(data);
  return new Response(typeof content === "string" ? content : new Uint8Array(content), {
    headers: downloadHeaders(`${data.model} ${data.version}`, format.extension, format.contentType),
  });
}
