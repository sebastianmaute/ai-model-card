import { ProofError } from "./proof-error";

const TIMEOUT_MS = 15_000;
const MAX_ANSWER_BYTES = 1_000_000;

async function readLimited(response: Response): Promise<Buffer> {
  const reader = response.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const part = await reader?.read();
    if (!part || part.done) return Buffer.concat(parts);
    size += part.value.length;
    if (size > MAX_ANSWER_BYTES) {
      await reader?.cancel();
      throw new ProofError("The service sent too much data.");
    }
    parts.push(part.value);
  }
}

/** Asks an outside service, which may be slow, broken or hostile. Returns null for "not found". */
export async function fetchBytes(url: string, init: RequestInit = {}): Promise<Buffer | null> {
  try {
    const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.status === 404) return null;
    if (!response.ok) throw new ProofError(`The service answered with status ${response.status}.`);
    return await readLimited(response);
  } catch (error) {
    if (error instanceof ProofError) throw error;
    throw new ProofError("The service could not be reached.", { cause: error });
  }
}
