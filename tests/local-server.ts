import { onTestFinished } from "vitest";
import { openServer, type Answering, type ReceivedRequest } from "./http-server";

export type { ReceivedRequest };

/** A web server on this computer that ends with the test. */
export async function startServer(answer: Answering): Promise<{ url: string; requests: ReceivedRequest[] }> {
  const { url, requests, close } = await openServer(answer);
  onTestFinished(close);
  return { url, requests };
}
