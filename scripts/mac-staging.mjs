// Local-only operator entry point. Do not accept database destinations from the shell.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";

const command = process.argv[2];
if (process.platform !== "darwin" || process.env.NODE_ENV === "production" ||
    process.env.DATABASE_URL || process.env.CLERK_SECRET_KEY || process.env.CI === "true") {
  throw new Error("Use a clean non-production Mac shell without database or Clerk credentials.");
}
process.umask(0o077);
const dir = join(homedir(), ".micm-staging");
const data = join(dir, "postgres");
const pg = join(execFileSync("brew", ["--prefix", "postgresql@16"], { encoding: "utf8" }).trim(), "bin");
const env = { PATH: process.env.PATH, HOME: homedir(), LANG: "en_US.UTF-8" };
const root = join(import.meta.dirname, "..");
function run(bin, args, extra = {}) {
  execFileSync(bin, args, { cwd: root, env: { ...env, ...extra }, stdio: "inherit" });
}
function privatePath(path, directory = false) {
  const stat = lstatSync(path);
  if (stat.uid !== process.getuid() || (stat.mode & 0o077) || !(directory ? stat.isDirectory() : stat.isFile())) {
    throw new Error("Local staging files must be private to this account.");
  }
}

if (command === "init") mkdirSync(dir, { mode: 0o700, recursive: true });
privatePath(dir, true);
const ctl = (...args) => run(join(pg, "pg_ctl"), ["-D", data, ...args]);
if (command === "init") {
  if (readdirSync(dir).length) throw new Error("Local staging already exists. Use start or check.");
  run(join(pg, "initdb"), ["-D", data, "-U", "micm_local", "--auth-local=trust", "--auth-host=reject",
    "--encoding=UTF8", "--locale=C", "-c", "listen_addresses=", "-c", "unix_socket_directories=" + dir]);
  writeFileSync(join(dir, "namespace"), "q1-disposable-" + randomBytes(4).toString("hex"), { flag: "wx" });
  writeFileSync(join(dir, "clerk.env"), "CLERK_PUBLISHABLE_KEY=\nCLERK_SECRET_KEY=\n", { flag: "wx" });
}
privatePath(data, true);
const namespace = readFileSync(join(dir, "namespace"), "utf8").trim();
if (!/^q1-disposable-[a-f0-9]{8}$/.test(namespace)) throw new Error("Invalid local namespace.");
const origin = "http://127.0.0.1:43170";
const dbName = "micm_pilot_local";
const dbUrl = "postgresql://micm_local@localhost/" + dbName + "?host=" + encodeURIComponent(dir);
const dbArgs = ["-h", dir, "-U", "micm_local", "-d", dbName];
const sql = (...args) => run(join(pg, "psql"), ["-X", "-v", "ON_ERROR_STOP=1", ...dbArgs, ...args]);
if (command === "init" || command === "start") {
  ctl("start", "-l", join(dir, "postgres.log"), "-w");
  if (command === "init") run(join(pg, "createdb"), ["-h", dir, "-U", "micm_local", dbName]);
}
if (command === "stop") {
  ctl("stop", "-m", "fast", "-w");
} else if (["init", "start", "check", "serve", "test"].includes(command)) {
  const identity = execFileSync(join(pg, "psql"), ["-XAt", ...dbArgs, "-c",
    "SELECT current_setting('data_directory') WHERE inet_server_addr() IS NULL AND current_setting('listen_addresses') = ''"],
    { env, encoding: "utf8" }).trim();
  if (identity !== data) throw new Error("Unexpected database; stopping.");
  if (command === "init") {
    run("pnpm", ["--filter", "@workspace/db", "run", "migrate"], { DATABASE_URL: dbUrl });
    sql("-1", "-v", "ns=" + namespace, "-f", "scripts/mac-staging.sql");
  }
  sql("-c", "SELECT (SELECT count(*) FROM companies) AS companies, (SELECT count(*) FROM criteria) AS questions, (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM drizzle.__drizzle_migrations) AS migrations");
  process.stdout.write("Local rehearsal: " + namespace + "\n");
  if (command === "serve") {
    const file = join(dir, "clerk.env");
    privatePath(file);
    const { CLERK_PUBLISHABLE_KEY: pk, CLERK_SECRET_KEY: sk } = parseEnv(readFileSync(file, "utf8"));
    if (!/^pk_test_[A-Za-z0-9_-]{12,}={0,2}$/.test(pk) || !/^sk_test_[A-Za-z0-9_-]{12,}$/.test(sk)) {
      throw new Error("Set both staging development keys in ~/.micm-staging/clerk.env (mode 0600).");
    }
    const build = { PORT: "43170", BASE_PATH: "/", NODE_ENV: "production", VITE_ENABLE_DEMO_AUTH: "false",
      // Clerk forces HTTPS for absolute script hosts. Keep assets on the loopback origin.
      VITE_CLERK_PUBLISHABLE_KEY: pk, VITE_CLERK_PROXY_URL: "/api/__clerk" };
    run("pnpm", ["--filter", "@workspace/micm-platform", "run", "build"], build);
    run(join(root, "scripts/node_modules/.bin/tsx"), ["artifacts/api-server/src/macStaging.ts"], {
      ...build, CLERK_PUBLISHABLE_KEY: pk, CLERK_SECRET_KEY: sk, DATABASE_URL: dbUrl,
      CORS_ALLOWED_ORIGINS: origin, LOG_LEVEL: "silent", MICM_MAC_STAGING: "true",
    });
  }
  if (command === "test") {
    run("pnpm", ["run", "test:pilot"], { MICM_MAC_STAGING: "true", MICM_PILOT_RUN: "true",
      MICM_PILOT_ORIGIN: origin, MICM_PILOT_NAMESPACE: namespace });
  }
} else {
  throw new Error("Expected init, start, check, serve, test or stop.");
}
