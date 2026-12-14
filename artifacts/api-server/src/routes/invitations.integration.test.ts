import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.MICM_QUESTION_TEST_DATABASE_URL;
const schema = "invitations_" + randomUUID().replaceAll("-", "");
const recipient = "recipient@example.test";
vi.mock("@clerk/express", () => ({
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  getAuth: (req: { get(name: string): string }) => ({ userId: req.get("x-test-user") }),
  clerkClient: { users: { getUser: async (id: string) => ({
    id, emailAddresses: [{ emailAddress: recipient, verification: { status: "verified" } }],
  }) } },
}));

describe.skipIf(!url)("invitation transactions (disposable PostgreSQL)", () => {
  let pool: typeof import("@workspace/db").pool;
  let app: typeof import("../app").default;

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
      INSERT INTO companies(name) VALUES ('QA invitation');
      INSERT INTO users(clerk_user_id,email,role,company_id)
        VALUES ('issuer','issuer@example.test','company_admin',1);
    `);
    app = (await import("../app")).default;
  });
  afterAll(async () => {
    try {
      await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await pool?.end();
      vi.unstubAllEnvs();
    }
  });

  const path = "/api/invitations";
  const issue = async () => (await request(app).post(path).set("x-test-user", "issuer")
    .send({ email: recipient, role: "company_user" }).expect(201)).body;
  const accept = (token: string) => request(app).post(path + "/accept")
    .set("x-test-user", "recipient").send({ token });
  const cancel = (id: number) => request(app).post(`${path}/${id}/cancel`).set("x-test-user", "issuer");

  it("does not reissue while a pending recipient becomes a member", async () => {
    const data = { email: "concurrent@example.test", role: "company_user" };
    const create = () => request(app).post(path).set("x-test-user", "issuer").send(data);
    const { body } = await create().expect(201);
    const client = await pool.connect();
    try {
      // Hold the pending lookup until the concurrent membership commit is visible.
      await client.query("BEGIN");
      await client.query("LOCK TABLE invitations IN ACCESS EXCLUSIVE MODE");
      const attempt = create().then(result => result.status);
      await vi.waitFor(async () => {
        const locks = await client.query("SELECT 1 FROM pg_locks WHERE relation='invitations'::regclass AND NOT granted");
        expect(locks.rowCount).toBeGreaterThan(0);
      });
      await client.query("UPDATE invitations SET status='accepted' WHERE id=$1", [body.id]);
      await client.query("INSERT INTO users(clerk_user_id,email,company_id) VALUES ('concurrent',$1,1)", [data.email]);
      await client.query("COMMIT");
      expect(await attempt).toBe(409);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("waits for the issuance email lock before locking or consuming the invitation", async () => {
    const { id, token } = await issue();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [recipient]);
      const attempt = accept(token).then(result => result.status);
      await vi.waitFor(async () => {
        const waiting = await client.query(`
          SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted
          AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
        `);
        expect(waiting.rowCount).toBe(1);
      });
      const row = await client.query("SELECT status FROM invitations WHERE id=$1 FOR UPDATE NOWAIT", [id]);
      expect(row.rows[0].status).toBe("pending");
      await client.query("UPDATE invitations SET expires_at=clock_timestamp() WHERE id=$1", [id]);
      await client.query("COMMIT");
      expect(await attempt).toBe(409);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("checks expiry after waiting for an invitation lock", async () => {
    const { id, token } = await issue();
    const client = await pool.connect();
    try {
      await client.query("UPDATE invitations SET expires_at=clock_timestamp() + interval '1 second' WHERE id=$1", [id]);
      await client.query("BEGIN");
      await client.query("SELECT id FROM invitations WHERE id=$1 FOR UPDATE", [id]);
      const attempt = accept(token).then(result => result.status);
      await client.query("SELECT pg_sleep(1.1)");
      await client.query("COMMIT");
      expect(await attempt).toBe(409);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("rolls back consumption and membership when the audit write fails", async () => {
    const { id, token } = await issue();
    await pool.query("ALTER TABLE audit_logs ADD CONSTRAINT fail_accept CHECK (event_type <> 'invitation.accepted')");
    try {
      await accept(token).expect(500);
      expect((await pool.query("SELECT status FROM invitations WHERE id=$1", [id])).rows).toEqual([{ status: "pending" }]);
      expect((await pool.query("SELECT id FROM users WHERE email=$1", [recipient])).rows).toEqual([]);
    } finally {
      await pool.query("ALTER TABLE audit_logs DROP CONSTRAINT fail_accept");
    }
    await cancel(id).expect(200);
  });

  it.each(["accept", "cancel"])("commits exactly one transition for accept versus %s", async (other) => {
    const { id, token } = await issue();
    const responses = await Promise.all([accept(token), other === "accept" ? accept(token) : cancel(id)]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    const accepted = other === "accept" || responses[0].status === 200;
    const invite = (await pool.query("SELECT status, token FROM invitations WHERE id=$1", [id])).rows[0];
    expect(invite.status).toBe(accepted ? "accepted" : "expired");
    expect(invite.token).toMatch(/^v1:[a-f0-9]{64}$/);
    const events = await pool.query("SELECT event_type FROM audit_logs WHERE target_id=$1 ORDER BY id", [String(id)]);
    expect(events.rows.map(e => e.event_type)).toEqual(["invitation.created", accepted ? "invitation.accepted" : "invitation.cancelled"]);
    const members = await pool.query("SELECT company_id, role FROM users WHERE email=$1", [recipient]);
    expect(members.rows).toEqual(accepted ? [{ company_id: 1, role: "company_user" }] : []);
    await pool.query("DELETE FROM audit_logs WHERE target_id=$1", [String(id)]);
    await pool.query("DELETE FROM users WHERE email=$1", [recipient]);
  });
});
