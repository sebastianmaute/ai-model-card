import { setTimeout as wait } from "node:timers/promises";
import { ServiceError, fetchBytes } from "@/lib/fetch-bytes";
import { SourceError } from "./source";

const MAX_ANSWER_BYTES = 10_000_000;
const TIMEOUT_MS = 30_000;
const TOO_MANY_REQUESTS = 429;

/** Later attempts, after this many milliseconds each. */
export type RetryDelays = readonly number[];
export const RETRY_DELAYS: RetryDelays = [1_000, 4_000];

/** Without a status, the connection failed. An answer that is too large has no cause, and stays too large. */
const isTemporary = ({ status, cause }: ServiceError): boolean =>
  status === null ? cause !== undefined : status === TOO_MANY_REQUESTS || status >= 500;

export const unreadable = (service: string): SourceError =>
  new SourceError(`${service} gave an answer that cannot be read.`);

/** Asks a service for JSON, and again after a while if it has a temporary problem. */
export async function requestJson(service: string, url: string, init: RequestInit, delays: RetryDelays): Promise<unknown> {
  try {
    const answer = await fetchBytes(url, init, { maxBytes: MAX_ANSWER_BYTES, timeoutMs: TIMEOUT_MS });
    return JSON.parse(answer.toString("utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) throw unreadable(service);
    if (!(error instanceof ServiceError)) throw error;
    const [delay, ...later] = delays;
    if (delay === undefined || !isTemporary(error)) throw new SourceError(`${service} ${error.message}`, { cause: error });
    await wait(delay);
    return requestJson(service, url, init, later);
  }
}
