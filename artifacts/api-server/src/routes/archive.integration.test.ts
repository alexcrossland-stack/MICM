import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import request from "supertest";
import { listenForTests } from "./testServer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.MICM_QUESTION_TEST_DATABASE_URL;
const schema = "archive_" + randomUUID().replaceAll("-", "");
const recipient = "recipient@example.test";
vi.mock("@clerk/express", () => ({
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  getAuth: (req: { get(name: string): string }) => ({ userId: req.get("x-test-user") }),
  clerkClient: { users: { getUser: async (id: string) => ({
    id, emailAddresses: [{ emailAddress: recipient, verification: { status: "verified" } }],
  }) } },
}));

describe.skipIf(!url)("archive transactions (disposable PostgreSQL)", () => {
  let pool: typeof import("@workspace/db").pool;
  let app: Awaited<ReturnType<typeof listenForTests>>;

  beforeAll(async () => {
    const target = new URL(url!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) ||
        target.pathname !== "/micm_questions_test" || target.search) {
      throw new Error("Use a disposable loopback micm_questions_test database without connection overrides");
    }
    // Never use public: the question migration suite recreates it in parallel.
    target.searchParams.set("options", "-c search_path=" + schema);
    vi.stubEnv("DATABASE_URL", target.href);
    pool = (await import("@workspace/db")).pool;
    await pool.query(`CREATE SCHEMA "${schema}"`);
    const dir = new URL("../../../../lib/db/migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(new URL(file, dir), "utf8");
      await pool.query(sql.replaceAll('"public".', `"${schema}".`));
    }
    await pool.query(`
      INSERT INTO companies(name) VALUES ('QA archive');
      INSERT INTO users(clerk_user_id,email,role,company_id,is_active) VALUES
        ('issuer','issuer@example.test','company_admin',1,true),
        ('member','member@example.test','company_user',1,true),
        ('disabled','disabled@example.test','company_user',1,false),
        ('global','global@example.test','super_admin',null,true);
      INSERT INTO assessment_cycles(company_id,name) VALUES (1,'Original');
      INSERT INTO actions(company_id,title) VALUES (1,'Original');
    `);
    app = await listenForTests((await import("../app")).default);
  });
  afterAll(async () => {
    try {
      await app?.[Symbol.asyncDispose]();
      await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await pool?.end();
      vi.unstubAllEnvs();
    }
  });

  const archive = (isActive = false) => request(app).patch("/api/companies/1")
    .set("x-test-user", "global").send({ isActive });
  const invite = async () => (await request(app).post("/api/invitations")
    .set("x-test-user", "issuer").send({ email: recipient, role: "company_user" }).expect(201)).body;

  it.each(["archive", "cleanup"])("rolls back %s if the audit insert fails", async operation => {
    const { id } = await invite();
    await pool.query("ALTER TABLE audit_logs ADD CONSTRAINT fail_archive CHECK (event_type NOT LIKE 'company.%')");
    try {
      const attempt = operation === "archive" ? archive() : request(app).post("/api/companies/1/cleanup")
        .set("x-test-user", "global").send({ confirmCompanyName: "QA archive", dryRun: false });
      await attempt.expect(500);
      expect((await pool.query("SELECT is_active FROM companies")).rows).toEqual([{ is_active: true }]);
      expect((await pool.query("SELECT count(*)::int AS n FROM users WHERE company_id=1 AND is_active")).rows).toEqual([{ n: 2 }]);
      expect((await pool.query("SELECT status FROM invitations WHERE id=$1", [id])).rows).toEqual([{ status: "pending" }]);
    } finally {
      await pool.query("ALTER TABLE audit_logs DROP CONSTRAINT fail_archive");
    }
    await request(app).post(`/api/invitations/${id}/cancel`).set("x-test-user", "issuer").expect(200);
  });

  it("serialises queued saves with archive and restores only active members, never pending links", async () => {
    const { id, token } = await invite();
    const me = (actor: string) => request(app).get("/api/users/me/role").set("x-test-user", actor);
    await me("member").expect(200);
    const client = await pool.connect();
    try {
      // Hold expiry so the company update is locked but invisible to ordinary reads.
      await client.query("BEGIN");
      await client.query("SELECT id FROM invitations WHERE id=$1 FOR UPDATE", [id]);
      const freeze = archive().then(r => r.status);
      const waitForBlocked = async (n: number) => vi.waitFor(async () => {
        const waiting = await client.query(`
          SELECT DISTINCT pid FROM pg_locks WHERE NOT granted AND pid IN (
            SELECT pid FROM pg_locks WHERE relation='companies'::regclass
          )`);
        expect(waiting.rowCount).toBeGreaterThanOrEqual(n);
      }, { timeout: 2000 });
      await waitForBlocked(1);
      const saves = ["actions", "assessments"].map(path => request(app).patch(`/api/${path}/1`)
        .set("x-test-user", "issuer").send(path === "actions" ? { title: "Late" } : { name: "Late" })
        .then(r => r.status));
      await waitForBlocked(3);
      await client.query("COMMIT");
      expect(await freeze).toBe(200);
      expect(await Promise.all(saves)).toEqual([409, 409]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    await me("member").expect(403);
    await me("issuer").expect(403);
    await request(app).get("/api/actions/1").set("x-test-user", "global").expect(200)
      .expect(r => { expect(r.body.title).toBe("Original"); });
    expect((await pool.query("SELECT name FROM assessment_cycles")).rows).toEqual([{ name: "Original" }]);
    await archive(true).expect(200);
    await me("issuer").expect(200);
    await me("member").expect(200);
    await me("disabled").expect(403);
    await request(app).post("/api/invitations/accept").set("x-test-user", "recipient").send({ token }).expect(409);
    expect((await pool.query("SELECT status FROM invitations WHERE id=$1", [id])).rows).toEqual([{ status: "expired" }]);
  });
});
