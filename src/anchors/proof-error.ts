/** A proof that is wrong or damaged, or a service that did not give one. */
export class ProofError extends Error {
  override name = "ProofError";
}
