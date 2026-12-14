// Streamed from the validated checkout over SSH under a host-side flock.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readlinkSync, renameSync, symlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { parseEnv } from "node:util";

const fullSha = /^[a-f0-9]{40}$/;

function privateFile(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw new Error("Private regular file required");
  return readFileSync(path, "utf8");
}

function matchesWeb(html, sha) {
  const markers = html.match(/<meta name="micm-release"[^>]*>/g);
  return markers?.length === 1 && markers[0] === '<meta name="micm-release" content="' + sha + '">';
}

function execute(command, args, options) {
  return execFileSync(command, args, {
    ...options, encoding: "utf8", stdio: ["ignore", command === "git" ? "pipe" : "ignore", "ignore"],
  })?.trim();
}

async function verify(fetch, origin, port, sha) {
  const endpoints = [
    "http://127.0.0.1:3000/api/healthz", origin + "/api/healthz",
    "http://127.0.0.1:" + port + "/", origin + "/",
  ];
  async function matches(url) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(4000), redirect: "error", cache: "no-store",
      });
      if (response.status !== 200) return false;
      if (url.endsWith("/healthz")) {
        const health = await response.json();
        return health.status === "ok" && health.database?.status === "ok" &&
          health.commit === sha.slice(0, 12);
      }
      return matchesWeb(await response.text(), sha);
    } catch {
      return false;
    }
  }

  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 1500));
    if ((await Promise.all(endpoints.map(matches))).every(Boolean)) return;
  }
  throw new Error("Loopback/public identity or health check failed");
}

export async function deploy(root, sha, origin, { run = execute, fetch = globalThis.fetch } = {}) {
  if (!fullSha.test(sha) || !/^https:\/\/[a-z0-9.-]+$/.test(origin)) throw new Error("Invalid target");
  const current = join(root, "current");
  const previous = readlinkSync(current);
  const old = basename(previous);
  const candidate = join(root, "releases", sha);
  const approved = () => privateFile(join(root, "approve-release")).trim() === old + " " + sha;

  if (!fullSha.test(old) || previous !== join(root, "releases", old) || old === sha || !approved()) {
    throw new Error("Prepared layout and approved release/rollback pair required");
  }

  const config = parseEnv(privateFile(join(root, ".env.production")));
  const required = ["DATABASE_URL", "CLERK_SECRET_KEY", "CLERK_PUBLISHABLE_KEY"];
  if (config.NODE_ENV !== "production" || config.BASE_PATH !== "/" ||
      !/^[1-9]\d{0,4}$/.test(config.PORT) || Number(config.PORT) > 65535 || config.PORT === "3000" ||
      required.some(key => !config[key]?.trim()) ||
      config.CLERK_PUBLISHABLE_KEY !== config.VITE_CLERK_PUBLISHABLE_KEY ||
      ![undefined, "false"].includes(config.ENABLE_DEMO_AUTH) ||
      ![undefined, "false"].includes(config.VITE_ENABLE_DEMO_AUTH)) {
    throw new Error("Invalid production configuration");
  }
  const env = { ...process.env, ...config, ENABLE_DEMO_AUTH: "false", VITE_ENABLE_DEMO_AUTH: "false" };
  const git = (args, cwd = root) => run("git", args, { cwd });
  const head = dir => git(["rev-parse", "--verify", "HEAD^{commit}"], dir);
  const fresh = () => {
    git(["fetch", "--no-tags", "origin", "refs/heads/main"]);
    return git(["rev-parse", "--verify", "FETCH_HEAD^{commit}"]) === sha;
  };
  if (!fresh()) return "superseded";
  if (head(previous) !== old) throw new Error("Unexpected previous release");
  git(["merge-base", "--is-ancestor", old, sha]);
  await verify(fetch, origin, config.PORT, old);

  process.stdout.write("Building " + sha + "; retaining " + old + "\n");
  git(["worktree", "add", "--detach", candidate, sha]);
  if (head(candidate) !== sha) throw new Error("Unexpected candidate");
  run("pnpm", ["install", "--frozen-lockfile"], { cwd: candidate });
  const buildEnv = {
    ...process.env, NODE_ENV: "production", MICM_EXPECTED_SHA: sha,
    PORT: config.PORT, BASE_PATH: config.BASE_PATH, VITE_ENABLE_DEMO_AUTH: "false",
    VITE_CLERK_PUBLISHABLE_KEY: config.VITE_CLERK_PUBLISHABLE_KEY,
    VITE_CLERK_PROXY_URL: config.VITE_CLERK_PROXY_URL ?? "",
  };
  for (const app of ["api-server", "micm-platform"]) {
    run("pnpm", ["--filter", "@workspace/" + app, "run", "build"], { cwd: candidate, env: buildEnv });
  }
  const api = readFileSync(join(candidate, "artifacts/api-server/dist/index.mjs"), "utf8");
  const html = readFileSync(join(candidate, "artifacts/micm-platform/dist/public/index.html"), "utf8");
  if (!api.includes(JSON.stringify(sha)) || !matchesWeb(html, sha)) {
    throw new Error("Build output identity mismatch");
  }

  function checkPair() {
    if (!approved() || readlinkSync(current) !== previous || head(candidate) !== sha || head(previous) !== old) {
      throw new Error("Release state or approval changed");
    }
  }
  if (!fresh()) return "superseded";
  checkPair();
  process.stdout.write("Applying approved migrations\n");
  run("pnpm", ["--filter", "@workspace/db", "run", "migrate"], { cwd: candidate, env });
  if (!fresh()) throw new Error("Superseded after migration");
  checkPair();

  function activate(dir) {
    const link = current + "." + process.pid;
    symlinkSync(dir, link);
    renameSync(link, current);
  }
  async function restartAndVerify(revision) {
    run("pm2", ["restart", "micm-api", "--update-env"], { cwd: root, env: { ...env, PORT: "3000" } });
    run("pm2", ["restart", "micm-web", "--update-env"], { cwd: root, env });
    await verify(fetch, origin, config.PORT, revision);
    run("pm2", ["save"], { cwd: root });
  }

  process.stdout.write("Switching both services\n");
  activate(candidate);
  try {
    await restartAndVerify(sha);
  } catch {
    // Approval certifies this exact pair remains safe on the migrated schema.
    if (approved() && readlinkSync(current) === candidate && head(previous) === old) {
      process.stdout.write("Promotion failed; restoring approved pair\n");
      activate(previous);
      await restartAndVerify(old);
      process.stdout.write("Previous pair verified; promotion failed\n");
    }
    throw new Error("Promotion failed");
  }
  return "verified";
}

if (process.argv[1] === "-") {
  try {
    const result = await deploy(process.cwd(), process.argv[2], process.argv[3]);
    process.stdout.write("Release: " + result + "\n");
  } catch {
    // Child errors can include credentials or configuration. Never forward them.
    process.stderr.write("Release stopped. Keep traffic isolated until both artifacts are verified.\n");
    process.exitCode = 1;
  }
}
