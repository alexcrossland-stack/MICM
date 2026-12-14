import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import request from "supertest";
import { listenForTests } from "./testServer";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const url = process.env.MICM_QUESTION_TEST_DATABASE_URL;
const schema = "membership_" + randomUUID().replaceAll("-", "");
vi.mock("@clerk/express", () => ({
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  getAuth: (req: { get(name: string): string }) => ({ userId: req.get("x-test-user") }),
}));

describe.skipIf(!url)("membership transactions (disposable PostgreSQL)", () => {
  let pool: typeof import("@workspace/db").pool;
  let app: Awaited<ReturnType<typeof listenForTests>>;

  beforeAll(async () => {
    const target = new URL(url!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) ||
        target.pathname !== "/micm_questions_test" || target.search) {
      throw new Error("Use a disposable loopback micm_questions_test database without connection overrides");
    }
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
      INSERT INTO companies(name) VALUES ('Alpha'), ('Beta');
      INSERT INTO domains(id,name) VALUES (1,'Strategy');
      INSERT INTO categories(id,domain_id,name) VALUES (1,1,'Planning');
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

  beforeEach(async () => {
    await pool.query(`
      DELETE FROM audit_logs;
      DELETE FROM criterion_notes;
      DELETE FROM scores;
      DELETE FROM assessment_assignees;
      DELETE FROM actions;
      DELETE FROM assessment_questions;
      DELETE FROM assessment_cycles;
      DELETE FROM users;
      UPDATE companies SET is_active = true;
      INSERT INTO users(id, clerk_user_id, email, role, company_id, is_active) VALUES
        (1,'one','one@example.test','super_admin',NULL,true),
        (2,'two','two@example.test','super_admin',NULL,true),
        (3,'admin','admin@example.test','company_admin',1,true),
        (4,'member','member@example.test','company_user',1,true),
        (5,'disabled','disabled@example.test','super_admin',NULL,false);
    `);
  });

  const patch = (actor: string, id: number, body: object) =>
    request(app).patch("/api/users/" + id).set("x-test-user", actor).send(body);
  const globalAdmins = async () => (await pool.query(
    "SELECT id FROM users WHERE role='super_admin' AND company_id IS NULL AND is_active ORDER BY id",
  )).rows;

  it.each(["self", "other"])("serialises concurrent demotions of %s and reloads authority", async mode => {
    const client = await pool.connect();
    const demote = { role: "company_user", companyId: 1 };
    try {
      // Release only once two distinct sessions are queued behind the membership lock.
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(20261214, 2)");
      const attempts = Promise.all([
        patch("one", mode === "self" ? 1 : 2, demote),
        patch("two", mode === "self" ? 2 : 1, demote),
      ]);
      await vi.waitFor(async () => {
        const waiting = await client.query(`SELECT DISTINCT pid FROM pg_locks
          WHERE locktype='advisory' AND classid=20261214 AND objid=2 AND NOT granted
          AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`);
        expect(waiting.rowCount).toBe(2);
      }, { timeout: 3000 });
      await client.query("COMMIT");
      expect((await attempts).map(r => r.status).sort()).toEqual([200, mode === "self" ? 409 : 403]);
      expect(await globalAdmins()).toHaveLength(1);
      const events = await pool.query("SELECT event_type FROM audit_logs ORDER BY id");
      expect(events.rows.map(e => e.event_type)).toEqual(["user.role_changed", "user.company_changed"]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("refuses self-deactivation and unauthorised moves even with another active admin", async () => {
    await patch("one", 1, { isActive: false }).expect(409);
    await patch("admin", 4, { companyId: 2 }).expect(403);
    await patch("member", 4, { role: "super_admin", companyId: null }).expect(403);
    await patch("one", 2, { isActive: false }).expect(200);
    await patch("one", 1, { role: "company_admin", companyId: 2 }).expect(409);
    expect(await globalAdmins()).toEqual([{ id: 1 }]);
  });

  it.each(["actor", "target", "archive"])("locks companies before users and refuses a stale %s", async change => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout = '1s'");
      await client.query("SELECT id FROM companies WHERE id=2 FOR UPDATE");
      const attempt = patch("one", 4, { companyId: 2 }).then(r => r.status);
      await vi.waitFor(async () => {
        const blocked = await client.query(`SELECT 1 FROM pg_stat_activity
          WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))`);
        expect(blocked.rowCount).toBeGreaterThan(0);
      });
      // Source company 1 is already locked; neither membership should be locked yet.
      await expect(pool.query("SELECT id FROM companies WHERE id=1 FOR UPDATE NOWAIT"))
        .rejects.toMatchObject({ code: "55P03" });
      if (change === "archive") await client.query("UPDATE companies SET is_active=false WHERE id=2");
      else if (change === "actor") await client.query("UPDATE users SET is_active=false WHERE id=1");
      else await client.query("UPDATE users SET role='company_admin' WHERE id=4");
      await client.query("COMMIT");
      expect(await attempt).toBe(409);
      expect((await pool.query("SELECT company_id FROM users WHERE id=4")).rows).toEqual([{ company_id: 1 }]);
      expect((await pool.query("SELECT id FROM audit_logs")).rows).toEqual([]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("rolls back role, company and earlier audit events on a later audit failure", async () => {
    await pool.query("ALTER TABLE audit_logs ADD CONSTRAINT fail_move CHECK (event_type <> 'user.company_changed')");
    try {
      await patch("one", 4, { role: "company_admin", companyId: 2 }).expect(500);
      expect((await pool.query("SELECT role, company_id FROM users WHERE id=4")).rows)
        .toEqual([{ role: "company_user", company_id: 1 }]);
      expect((await pool.query("SELECT id FROM audit_logs")).rows).toEqual([]);
    } finally {
      await pool.query("ALTER TABLE audit_logs DROP CONSTRAINT fail_move");
    }
  });

  it("rejects duplicate normalised mappings and preserves outstanding work", async () => {
    await pool.query("UPDATE users SET email=' MEMBER@EXAMPLE.TEST ' WHERE id=5");
    await patch("one", 4, { companyId: 2 }).expect(409);
    await pool.query("UPDATE users SET email='disabled@example.test' WHERE id=5");
    await pool.query("INSERT INTO actions(company_id,title,assigned_user_id) VALUES (1,'Task',4)");
    await patch("one", 4, { companyId: 2 }).expect(409);
    await pool.query("UPDATE actions SET status='completed'");
    await pool.query("INSERT INTO assessment_cycles(company_id,name) VALUES (1,'Draft')");
    await pool.query("INSERT INTO assessment_assignees(assessment_id,user_id) SELECT id,4 FROM assessment_cycles");
    await patch("one", 4, { companyId: 2 }).expect(409);
    await pool.query("UPDATE assessment_assignees SET completed_at=now()");
    await patch("one", 4, { companyId: 2 }).expect(409);
    await pool.query("UPDATE assessment_cycles SET status='active'");
    const submitted = await patch("one", 4, { companyId: 2 }).expect(409);
    expect(submitted.body.error).toMatch(/retain.*history.*separate membership/i);
    await pool.query("UPDATE assessment_cycles SET status='completed', completed_at=now()");
    await patch("one", 4, { companyId: 2 }).expect(200);
    expect((await pool.query("SELECT user_id FROM assessment_assignees")).rows).toEqual([{ user_id: 4 }]);
    expect((await pool.query("SELECT assigned_user_id,company_id FROM actions")).rows)
      .toEqual([{ assigned_user_id: 4, company_id: 1 }]);
  });

  it.each([
    { userId: 4, history: "score" },
    { userId: 4, history: "note" },
    { userId: 2, history: "score" },
    { userId: 2, history: "note" },
  ])("retains a completed $history for user $userId without relying on an assignment", async ({ userId, history }) => {
    await pool.query(`
      INSERT INTO assessment_cycles(id,company_id,name,status,completed_at) VALUES (10,1,'Closed','completed',now());
      INSERT INTO assessment_questions(id,assessment_id,category_id,domain_id,domain_name,domain_order,category_name,category_order,name)
        VALUES (20,10,1,1,'Strategy',1,'Planning',1,'Review');
    `);
    if (history === "score") {
      await pool.query("INSERT INTO scores(assessment_id,user_id,assessment_question_id,score) VALUES (10,$1,20,0)", [userId]);
    } else {
      await pool.query("INSERT INTO criterion_notes(company_id,assessment_id,assessment_question_id,author_user_id,note) VALUES (1,10,20,$1,'Evidence')", [userId]);
    }
    const readMember = async () => (await pool.query("SELECT * FROM users WHERE id=$1", [userId])).rows;
    const before = await readMember();
    const response = await patch("one", userId, { role: "company_admin", companyId: 2 }).expect(409);
    expect(response.body.error).toMatch(/retain.*history.*separate membership/i);
    expect(await readMember()).toEqual(before);
    expect((await pool.query("SELECT id FROM audit_logs")).rows).toEqual([]);
    expect((await pool.query(history === "score"
      ? "SELECT user_id FROM scores WHERE assessment_id=10 AND score=0"
      : "SELECT author_user_id AS user_id FROM criterion_notes WHERE assessment_id=10 AND note='Evidence'")).rows)
      .toEqual([{ user_id: userId }]);
  });

  it("does not deactivate a promoted global admin from a stale cleanup list", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("LOCK TABLE users IN SHARE MODE");
      const cleanup = request(app).post("/api/companies/1/cleanup").set("x-test-user", "one")
        .send({ confirmCompanyName: "Alpha" }).then(r => r.body);
      await vi.waitFor(async () => {
        const waiting = await client.query("SELECT 1 FROM pg_locks WHERE relation='users'::regclass AND NOT granted");
        expect(waiting.rowCount).toBeGreaterThan(0);
      });
      await client.query("UPDATE users SET company_id=NULL, role='super_admin' WHERE id=4");
      await client.query("COMMIT");
      expect((await cleanup).usersDeactivated).toBe(1);
      expect(await globalAdmins()).toEqual([{ id: 1 }, { id: 2 }, { id: 4 }]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
