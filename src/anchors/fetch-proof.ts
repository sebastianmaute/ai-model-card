import { ServiceError, fetchBytes } from "@/lib/fetch-bytes";
import { ProofError } from "./proof-error";

/** Asks a service for a proof. Returns null for "not found". */
export async function fetchProof(url: string, init: RequestInit = {}): Promise<Buffer | null> {
  try {
    return await fetchBytes(url, init);
  } catch (error) {
    if (!(error instanceof ServiceError)) throw error;
    if (error.status === 404) return null;
    throw new ProofError(`The service ${error.message}`, { cause: error });
  }
}
