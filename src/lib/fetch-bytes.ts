const TIMEOUT_MS = 15_000;
const MAX_ANSWER_BYTES = 1_000_000;

/** A service that is down, or that answered with something unusable. The message continues "The service …". */
export class ServiceError extends Error {
  override name = "ServiceError";
  readonly status: number | null;

  constructor(message: string, options: ErrorOptions & { status?: number } = {}) {
    super(message, options);
    this.status = options.status ?? null;
  }
}

type Limits = Readonly<{ maxBytes?: number; timeoutMs?: number }>;

async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  const reader = response.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const part = await reader?.read();
    if (!part || part.done) return Buffer.concat(parts);
    size += part.value.length;
    if (size > maxBytes) {
      await reader?.cancel();
      throw new ServiceError("sent too much data.");
    }
    parts.push(part.value);
  }
}

/** Asks an outside service, which may be slow, broken or hostile. */
export async function fetchBytes(
  url: string,
  init: RequestInit = {},
  { maxBytes = MAX_ANSWER_BYTES, timeoutMs = TIMEOUT_MS }: Limits = {},
): Promise<Buffer> {
  try {
    const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServiceError(`answered with status ${response.status}.`, { status: response.status });
    }
    return await readLimited(response, maxBytes);
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError("could not be reached.", { cause: error });
  }
}
