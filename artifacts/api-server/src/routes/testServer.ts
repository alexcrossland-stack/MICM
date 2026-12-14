import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";

// Pass Supertest an already-listening server so it doesn't bind and tear
// down a new ephemeral port for every request. Never share a cookie agent.
export async function listenForTests(handler: RequestListener) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
}
