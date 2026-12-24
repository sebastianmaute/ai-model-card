import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { onTestFinished } from "vitest";

export type ReceivedRequest = Readonly<{ method: string; path: string; headers: Record<string, unknown>; body: Buffer }>;
type Answer = Readonly<{ status?: number; body?: Uint8Array | string; headers?: Record<string, string> }>;

/** A web server on this computer that ends with the test. */
export async function startServer(
  answer: (request: ReceivedRequest) => Answer | Promise<Answer>,
): Promise<{ url: string; requests: ReceivedRequest[] }> {
  const requests: ReceivedRequest[] = [];
  const server = createServer(async (request, response) => {
    const body = await buffer(request);
    const received = { method: request.method ?? "", path: request.url ?? "", headers: request.headers, body };
    requests.push(received);
    const { status = 200, body: content = "", headers = {} } = await answer(received);
    response.writeHead(status, headers).end(content);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}
