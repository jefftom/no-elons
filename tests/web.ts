/** A tiny pretend internet: every hostname leads to one local server. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Network } from "@/server/safe-fetch";

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

export async function startWeb() {
  const pages = new Map<string, Handler>();
  const hits: string[] = [];
  const server = createServer((req, res) => {
    const address = `${req.headers.host?.replace(/:\d+$/, "")}${req.url}`;
    hits.push(address);
    const page = pages.get(address);
    if (page) page(req, res);
    else res.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const network: Network = {
    resolve: async () => [{ address: "127.0.0.1", family: 4 }],
    allows: () => true,
    port: (server.address() as AddressInfo).port,
  };
  return {
    network,
    hits,
    on: (address: string, handler: Handler) => void pages.set(address, handler),
    html: (address: string, html: string) =>
      void pages.set(address, (_req, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html)),
    redirect: (address: string, to: string) => void pages.set(address, (_req, res) => res.writeHead(302, { Location: to }).end()),
    clear() {
      pages.clear();
      hits.length = 0;
    },
    async stop() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}
