import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLERK_PROXY_PATH,
  clerkProxyMiddleware,
  getClerkProxyHost,
} from "./clerkProxyMiddleware";

afterEach(() => vi.unstubAllEnvs());

describe("proxy handling", () => {
  it("does not trust arbitrary IPv4 peers for a short IPv6 prefix", () => {
    const app = express();
    // GHSA-jqcg-44mw-7w3h: only a full mapped prefix should match IPv4.
    app.set("trust proxy", "::ffff:10.0.0.0/8");
    expect(app.get("trust proxy fn")("192.0.2.1")).toBe(false);
    app.set("trust proxy", "::ffff:10.0.0.0/104");
    expect(app.get("trust proxy fn")("10.0.0.1")).toBe(true);
  });

  it("keeps the original public host and passes through locally without Clerk", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const app = express();
    app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());
    app.get(`${CLERK_PROXY_PATH}/v1/client`, (req, res) => {
      res.json({ host: getClerkProxyHost(req) });
    });
    await request(app)
      .get(`${CLERK_PROXY_PATH}/v1/client`)
      .set("X-Forwarded-Host", "public.example, internal.example")
      .expect(200, { host: "public.example" });
  });
});
