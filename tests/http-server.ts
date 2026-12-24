import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";

export type ReceivedRequest = Readonly<{ method: string; path: string; headers: Record<string, unknown>; body: Buffer }>;
export type Answer = Readonly<{ status?: number; body?: Uint8Array | string; headers?: Record<string, string> }>;
export type Answering = (request: ReceivedRequest) => Answer | Promise<Answer>;

/** A web server on this computer. Whoever opens it has to close it. */
export async function openServer(
  answer: Answering,
): Promise<{ url: string; requests: ReceivedRequest[]; close: () => void }> {
  const requests: ReceivedRequest[] = [];
  const server = createServer(async (request, response) => {
    const body = await buffer(request);
    const received = { method: request.method ?? "", path: request.url ?? "", headers: request.headers, body };
    requests.push(received);
    const { status = 200, body: content = "", headers = {} } = await answer(received);
    response.writeHead(status, headers).end(content);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, close };
}
