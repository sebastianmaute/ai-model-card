import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { AppError, NotFound } from "@/domain/errors";
import { requireActor } from "@/lib/actor";
import { downloadHeaders } from "@/lib/download";
import { env } from "@/lib/env";
import { evidenceSigner } from "@/lib/evidence-key";
import { createEvidence } from "@/services/evidence";

type Context = Readonly<{ params: Promise<{ id: string }> }>;

const EXTENSION = "evidence.json";
const CONTENT_TYPE = "application/vnd.dsse.envelope.v1+json";

/** `POST`, because each download adds a history entry. */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const actor = await requireActor();
  // Another website must not be able to add history entries in the user's name.
  if (request.headers.get("origin") !== new URL(env().BETTER_AUTH_URL).origin) {
    return new Response("This request came from another website.", { status: 403 });
  }
  try {
    const signer = await evidenceSigner(getDb());
    if (!signer) notFound();
    const { title, content } = await createEvidence(getDb(), actor, (await params).id, signer);
    return new Response(content, { headers: downloadHeaders(title, EXTENSION, CONTENT_TYPE) });
  } catch (error) {
    if (error instanceof NotFound) notFound();
    if (error instanceof AppError) return new Response(error.message, { status: 409 });
    throw error;
  }
}
