// Separate local entry point, never imported by the production build.
import express from "express";
import { homedir } from "node:os";
import { join } from "node:path";
import { validateServerEnvironment } from "./lib/env";

const { port, isProduction } = validateServerEnvironment(process.env);
const socket = encodeURIComponent(join(homedir(), ".micm-staging"));
if (process.platform !== "darwin" || process.env.MICM_MAC_STAGING !== "true" ||
    !isProduction || port !== 43170 || !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") ||
    !process.env.CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_") ||
    process.env.DATABASE_URL !== "postgresql://micm_local@localhost/micm_pilot_local?host=" + socket) {
  throw new Error("Invalid local staging environment");
}
const { default: api } = await import("./app");
const assets = join(import.meta.dirname, "../../micm-platform/dist/public");
const server = express();
server.use((req, res, next) => {
  if (req.headers.host !== "127.0.0.1:43170" ||
      (req.headers.origin && req.headers.origin !== "http://127.0.0.1:43170")) {
    res.sendStatus(403);
    return;
  }
  delete req.headers["x-forwarded-host"];
  delete req.headers["x-forwarded-for"];
  req.headers["x-forwarded-proto"] = "http";
  next();
});
server.use(api);
server.use("/api", (_req, res) => { res.sendStatus(404); });
server.use(express.static(assets));
// Resolve relative to the public directory, even when the checkout is inside ~/.codex.
server.get("/{*path}", (_req, res) => res.sendFile("index.html", { root: assets }));
server.listen(port, "127.0.0.1", () => process.stdout.write("MICM staging: http://127.0.0.1:43170\n"));
