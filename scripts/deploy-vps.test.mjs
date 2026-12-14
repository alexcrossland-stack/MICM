import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deploy } from "./deploy-vps.mjs";
import { buildSha } from "./build-sha.mjs";

const old = "a".repeat(40);
const next = "b".repeat(40);
const origin = "https://example.invalid";
const config = [
  "NODE_ENV=production", "PORT=8080", "BASE_PATH=/", "DATABASE_URL=synthetic",
  "CLERK_SECRET_KEY=synthetic", "CLERK_PUBLISHABLE_KEY=public", "VITE_CLERK_PUBLISHABLE_KEY=public",
].join("\n");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("checks the requested SHA against Git, never trusting a runtime stamp", () => {
  vi.stubEnv("GITHUB_SHA", old);
  vi.stubEnv("MICM_EXPECTED_SHA", "");
  const actual = buildSha();
  expect(actual).toMatch(/^[a-f0-9]{40}$/);
  expect(actual).not.toBe(old);
  vi.stubEnv("MICM_EXPECTED_SHA", old);
  expect(() => buildSha()).toThrow();
});

function fixture(options = {}) {
  const root = mkdtempSync(join(tmpdir(), "micm-release-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const current = join(root, "current");
  const previous = join(root, "releases", old);
  const candidate = join(root, "releases", next);
  mkdirSync(previous, { recursive: true });
  if (!options.legacy) symlinkSync(previous, current);
  writeFileSync(join(root, ".env.production"), config + "\n" + (options.extra ?? ""), { mode: 0o600 });
  const approval = join(root, "approve-release");
  writeFileSync(approval, options.approval ?? old + " " + next, { mode: 0o600 });
  if (options.mode) chmodSync(approval, options.mode);
  const events = [];
  let tip = next;
  const run = (command, args, { cwd, env }) => {
    const line = [command, ...args].join(" ");
    events.push(line);
    if (line === options.fail) throw new Error("synthetic failure");
    if (line.startsWith("git fetch")) return tip;
    if (line.startsWith("git rev-parse")) return cwd === previous ? old : tip;
    if (line.startsWith("git worktree add")) mkdirSync(candidate);
    if (line.endsWith("api-server run build")) {
      const dir = join(cwd, "artifacts/api-server/dist");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "index.mjs"), JSON.stringify(options.apiSha ?? env.MICM_EXPECTED_SHA));
    }
    if (line.endsWith("micm-platform run build")) {
      const dir = join(cwd, "artifacts/micm-platform/dist/public");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "index.html"), '<meta name="micm-release" content="' +
        (options.webSha ?? env.MICM_EXPECTED_SHA) + '">');
    }
    if (line.endsWith("micm-platform run build") && options.advance) tip = "c".repeat(40);
    if (line.startsWith("pm2 restart")) events.push(env.PORT);
    if (options.restartFailure && line.startsWith("pm2 restart micm-web") && readlinkSync(current) === candidate) {
      if (options.revoke) writeFileSync(approval, "");
      throw new Error("synthetic restart failure");
    }
    return "";
  };
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    const active = readlinkSync(current) === previous ? old : next;
    const sha = url === options.stale ? old : active;
    if (url.endsWith("healthz")) {
      return Response.json({ status: "ok", database: { status: "ok" }, commit: sha.slice(0, 12) });
    }
    return new Response('<meta name="micm-release" content="' + sha + '">');
  };
  vi.useFakeTimers();
  vi.setTimerTickMode("nextTimerAsync");
  return { events, urls, previous, candidate, active: () => readlinkSync(current),
    start: () => deploy(root, next, origin, { run, fetch }) };
}

describe("VPS promotion", () => {
  it.each([
    { legacy: true }, { approval: "" }, { approval: next + " " + old }, { mode: 0o644 },
    { extra: "ENABLE_DEMO_AUTH=true" }, { extra: "VITE_ENABLE_DEMO_AUTH=true" },
    { extra: "NODE_ENV=development" }, { extra: "PORT=3000" }, { extra: "CLERK_SECRET_KEY=" },
    { fail: "git merge-base --is-ancestor " + old + " " + next },
  ])("fails closed before installation: %o", async (options) => {
    const f = fixture(options);
    await expect(f.start()).rejects.toThrow();
    expect(f.events.some(line => /^(pnpm|pm2)/.test(line))).toBe(false);
  });

  it("skips a queued SHA superseded during build", async () => {
    const f = fixture({ advance: true });
    await expect(f.start()).resolves.toBe("superseded");
    expect(f.events).not.toContain("pnpm --filter @workspace/db run migrate");
    expect(f.active()).toBe(f.previous);
  });

  it.each([{ apiSha: old }, { webSha: old }])("rejects stale outputs before migration: %o", async options => {
    const f = fixture(options);
    await expect(f.start()).rejects.toThrow();
    expect(f.events).not.toContain("pnpm --filter @workspace/db run migrate");
    expect(f.active()).toBe(f.previous);
  });

  it("recovers both services after a partial restart", async () => {
    const f = fixture({ restartFailure: true });
    await expect(f.start()).rejects.toThrow();
    expect(f.active()).toBe(f.previous);
    expect(f.events.filter(e => e.startsWith("pm2 restart"))).toHaveLength(4);
    expect(f.events.at(-1)).toBe("pm2 save");
  });

  it("stops without restoring a pair whose approval was withdrawn", async () => {
    const f = fixture({ restartFailure: true, revoke: true });
    await expect(f.start()).rejects.toThrow();
    expect(f.active()).toBe(f.candidate);
    expect(f.events).not.toContain("pm2 save");
  });

  it.each(["api-server run build", "micm-platform run build", "db run migrate"])(
    "retains both artifacts on failed %s", async (step) => {
      const fail = "pnpm --filter @workspace/" + step;
      const f = fixture({ fail });
      await expect(f.start()).rejects.toThrow();
      expect(f.events.at(-1)).toBe(fail);
      expect(f.active()).toBe(f.previous);
    },
  );

  it.each(["http://127.0.0.1:3000/api/healthz", "http://127.0.0.1:8080/",
    origin + "/api/healthz", origin + "/"])("rejects stale HTTP 200 at %s", async (url) => {
    const f = fixture({ stale: url });
    await expect(f.start()).rejects.toThrow();
    expect(f.urls.filter(u => u === url).length).toBeGreaterThan(2);
    expect(f.active()).toBe(f.previous);
    expect(f.events.filter(e => e.startsWith("pm2 restart"))).toHaveLength(4);
  });

  it("switches both artifacts after building and migrating; saves only after verification", async () => {
    const f = fixture();
    await f.start();
    expect(f.active()).toBe(f.candidate);
    expect(f.events.filter(line => !line.startsWith("git "))).toEqual([
      "pnpm install --frozen-lockfile",
      "pnpm --filter @workspace/api-server run build",
      "pnpm --filter @workspace/micm-platform run build",
      "pnpm --filter @workspace/db run migrate",
      "pm2 restart micm-api --update-env", "3000",
      "pm2 restart micm-web --update-env", "8080", "pm2 save",
    ]);
  });
});
