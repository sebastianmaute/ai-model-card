import { notFound } from "next/navigation";
import { AppError, ValidationFailed } from "@/domain/errors";
import { createRequest } from "@/evidence/certificate-request";
import { requireActor } from "@/lib/actor";
import { downloadHeaders } from "@/lib/download";
import { evidenceKey } from "@/lib/evidence-key";

const FILE_NAME = "Model Card Registry";
const CONTENT_TYPE = "application/pkcs10";

/** A certificate request for the signing key. It changes nothing, and contains only public data. */
export async function GET(request: Request): Promise<Response> {
  const actor = await requireActor();
  if (actor.role !== "admin") notFound();
  const { searchParams } = new URL(request.url);
  try {
    const key = evidenceKey();
    if (key === null) notFound();
    const subject = { name: searchParams.get("name") ?? "", organisation: searchParams.get("organisation") ?? "" };
    return new Response(await createRequest(key, subject), { headers: downloadHeaders(FILE_NAME, "csr", CONTENT_TYPE) });
  } catch (error) {
    if (error instanceof ValidationFailed) return new Response(Object.values(error.fields).join(" "), { status: 400 });
    if (error instanceof AppError) return new Response(error.message, { status: 409 });
    throw error;
  }
}
