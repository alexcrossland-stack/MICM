import request from "supertest";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../app";
import { listenForTests } from "./testServer";
import { sanitizeAuditMetadata } from "../lib/audit";
import { companyActionTotals, composeCompanyReport } from "../lib/reportComposition";

let app: Awaited<ReturnType<typeof listenForTests>>;
beforeAll(async () => {
  app = await listenForTests(handler);
  return () => app[Symbol.asyncDispose]();
});

type Row = Record<string, any>;
type TableRef = { __name: string; [key: string]: any };
type ColumnRef = { table: string; name: string };
type Predicate =
  | { kind: "email"; column: ColumnRef; value: string }
  | { kind: "unexpired"; column: ColumnRef }
  | { kind: "eq"; column: ColumnRef; value: any }
  | { kind: "and"; predicates: Predicate[] }
  | { kind: "or"; predicates: Predicate[] }
  | { kind: "inArray"; column: ColumnRef; values: any[] }
  | { kind: "notEq"; column: ColumnRef; value: any };

const mock = vi.hoisted(() => {
  type Rows = Record<string, Row[]>;

  const makeColumn = (tableName: string, name: string): ColumnRef => ({ table: tableName, name });
  const makeTable = (tableName: string, columns: string[]): TableRef => {
    const table: TableRef = { __name: tableName };
    for (const column of columns) table[column] = makeColumn(tableName, column);
    return table;
  };

  const tables = {
    companiesTable: makeTable("companies", [
      "id",
      "name",
      "sector",
      "size",
      "contactEmail",
      "currentStatusDescription",
      "currentChallenges",
      "stakeholderEngagement",
      "isActive",
      "createdAt",
      "updatedAt",
    ]),
    usersTable: makeTable("users", [
      "id",
      "clerkUserId",
      "email",
      "firstName",
      "lastName",
      "role",
      "companyId",
      "isActive",
      "createdAt",
      "updatedAt",
    ]),
    invitationsTable: makeTable("invitations", [
      "id",
      "email",
      "role",
      "companyId",
      "token",
      "status",
      "invitedById",
      "createdAt",
      "expiresAt",
    ]),
    domainsTable: makeTable("domains", ["id", "name", "description", "orderIndex"]),
    categoriesTable: makeTable("categories", ["id", "domainId", "name", "description", "orderIndex"]),
    criteriaTable: makeTable("criteria", [
      "isIncluded",
      "id",
      "categoryId",
      "name",
      "description",
      "baselineDescription",
      "excellenceDescription",
      "orderIndex",
    ]),
    assessmentCyclesTable: makeTable("assessmentCycles", [
      "questionsVersion", "questionsLockedAt", "questionsOrigin",
      "id",
      "companyId",
      "name",
      "description",
      "status",
      "startDate",
      "endDate",
      "createdAt",
      "updatedAt",
    ]),
    assessmentAssigneesTable: makeTable("assessmentAssignees", [
      "id",
      "assessmentId",
      "userId",
      "completedAt",
      "createdAt",
    ]),
    scoresTable: makeTable("scores", [
      "assessmentQuestionId",
      "id",
      "assessmentId",
      "userId",
      "criterionId",
      "score",
      "notes",
      "createdAt",
      "updatedAt",
    ]),
    criterionNotesTable: makeTable("criterionNotes", [
      "assessmentQuestionId",
      "id",
      "companyId",
      "assessmentId",
      "criterionId",
      "authorUserId",
      "note",
      "createdAt",
      "updatedAt",
    ]),
    actionsTable: makeTable("actions", [
      "id",
      "companyId",
      "assessmentId",
      "domainId",
      "title",
      "description",
      "status",
      "priority",
      "assignedUserId",
      "dueDate",
      "completedDate",
      "createdAt",
      "updatedAt",
    ]),
    maturityTargetsTable: makeTable("maturityTargets", [
      "id",
      "companyId",
      "domainId",
      "targetScore",
      "targetDate",
      "notes",
      "createdAt",
      "updatedAt",
    ]),
    auditLogsTable: makeTable("auditLogs", [
      "id",
      "actorUserId",
      "actorClerkUserId",
      "actorRole",
      "companyId",
      "eventType",
      "targetType",
      "targetId",
      "metadata",
      "createdAt",
    ]),
  };

  const now = new Date("2026-01-01T00:00:00.000Z");
  const clerkInvitationCreate = vi.fn(async () => ({ id: "clerk-invitation-test" }));
  const state: { authUserId: string; rows: Rows; nextIds: Record<string, number>; dbHealthy: boolean } = {
    authUserId: "clerk-super",
    rows: {},
    nextIds: {},
    dbHealthy: true,
  };

  const cloneDate = (date: Date) => new Date(date.toISOString());
  const dated = (row: Row) => ({ createdAt: cloneDate(now), updatedAt: cloneDate(now), ...row });

  function seedRows(): Rows {
    return {
      companies: [
        dated({
          id: 1,
          name: "Acme Precision",
          sector: "Manufacturing",
          size: "51-200",
          contactEmail: "admin@acme.test",
          currentStatusDescription: "Scaling output with pressure on cash and delivery.",
          currentChallenges: ["Cash flow pressure", "Production under-utilisation"],
          stakeholderEngagement: [
            {
              stakeholder: "QA board sponsor",
              engagementTopic: "Pilot readiness",
              contact: "Operations lead",
              dateOfContact: "2026-01-02",
            },
          ],
          isActive: true,
        }),
        dated({
          id: 2,
          name: "Beta Fabrication",
          sector: "Manufacturing",
          size: "11-50",
          contactEmail: "admin@beta.test",
          currentStatusDescription: "Stabilising workforce capacity and shop-floor flow.",
          currentChallenges: ["Labour and skills shortages", "Production under-utilisation"],
          stakeholderEngagement: [],
          isActive: true,
        }),
      ],
      users: [
        dated({ id: 1, clerkUserId: "clerk-super", email: "super@example.test", firstName: "Super", lastName: "Admin", role: "super_admin", companyId: null, isActive: true }),
        dated({ id: 2, clerkUserId: "clerk-admin-a", email: "admin-a@example.test", firstName: "Admin", lastName: "A", role: "company_admin", companyId: 1, isActive: true }),
        dated({ id: 3, clerkUserId: "clerk-user-a", email: "user-a@example.test", firstName: "User", lastName: "A", role: "company_user", companyId: 1, isActive: true }),
        dated({ id: 4, clerkUserId: "clerk-admin-b", email: "admin-b@example.test", firstName: "Admin", lastName: "B", role: "company_admin", companyId: 2, isActive: true }),
        dated({ id: 5, clerkUserId: "clerk-user-b", email: "user-b@example.test", firstName: "User", lastName: "B", role: "company_user", companyId: 2, isActive: true }),
      ],
      domains: [
        { id: 1, name: "Strategy", description: "Strategy domain", orderIndex: 1 },
        { id: 2, name: "Operations", description: "Operations domain", orderIndex: 2 },
      ],
      categories: [
        { id: 1, domainId: 1, name: "Planning", description: "Planning", orderIndex: 1 },
        { id: 2, domainId: 2, name: "Execution", description: "Execution", orderIndex: 2 },
      ],
      criteria: [
        { id: 1, categoryId: 1, name: "Strategy criterion 1", description: "Criterion", baselineDescription: "Baseline", excellenceDescription: "Excellence", orderIndex: 1 },
        { id: 2, categoryId: 1, name: "Strategy criterion 2", description: "Criterion", baselineDescription: "Baseline", excellenceDescription: "Excellence", orderIndex: 2 },
        { id: 3, categoryId: 2, name: "Operations criterion 1", description: "Criterion", baselineDescription: "Baseline", excellenceDescription: "Excellence", orderIndex: 3 },
      ],
      assessmentCycles: [
        dated({ id: 101, companyId: 1, name: "A Draft", description: "Draft cycle", status: "draft", startDate: null, endDate: null }),
        dated({ id: 102, companyId: 1, name: "A Active", description: "Active cycle", status: "active", startDate: null, endDate: null }),
        dated({ id: 103, companyId: 1, name: "A Complete", description: "Completed cycle", status: "completed", startDate: null, endDate: null }),
        dated({ id: 201, companyId: 2, name: "B Active", description: "Other tenant cycle", status: "active", startDate: null, endDate: null }),
        dated({ id: 202, companyId: 2, name: "B Complete", description: "Other tenant completed cycle", status: "completed", startDate: null, endDate: null }),
      ],
      assessmentAssignees: [
        { id: 1, assessmentId: 102, userId: 3, completedAt: null, createdAt: cloneDate(now) },
        { id: 2, assessmentId: 103, userId: 3, completedAt: cloneDate(now), createdAt: cloneDate(now) },
        { id: 3, assessmentId: 201, userId: 5, completedAt: null, createdAt: cloneDate(now) },
        { id: 4, assessmentId: 202, userId: 5, completedAt: cloneDate(now), createdAt: cloneDate(now) },
      ],
      scores: [
        dated({ id: 1, assessmentId: 103, userId: 3, criterionId: 1, score: 3, notes: "Done" }),
        dated({ id: 2, assessmentId: 103, userId: 3, criterionId: 2, score: 3, notes: "Done" }),
        dated({ id: 3, assessmentId: 103, userId: 3, criterionId: 3, score: 4, notes: "Done" }),
        dated({ id: 4, assessmentId: 202, userId: 5, criterionId: 1, score: 1, notes: "Other" }),
        dated({ id: 5, assessmentId: 202, userId: 5, criterionId: 2, score: 2, notes: "Other" }),
        dated({ id: 6, assessmentId: 202, userId: 5, criterionId: 3, score: 2, notes: "Other" }),
      ],
      criterionNotes: [
        dated({ id: 1, companyId: 1, assessmentId: 103, criterionId: 1, authorUserId: 2, note: "Customer evidence reviewed" }),
        dated({ id: 2, companyId: 2, assessmentId: 202, criterionId: 1, authorUserId: 4, note: "Beta evidence note" }),
      ],
      actions: [
        dated({ id: 1, companyId: 1, assessmentId: 103, domainId: 1, title: "A action", description: "Action", status: "not_started", priority: "medium", assignedUserId: 3, dueDate: null, completedDate: null }),
        dated({ id: 2, companyId: 2, assessmentId: 202, domainId: 2, title: "B action", description: "Action", status: "in_progress", priority: "high", assignedUserId: 5, dueDate: null, completedDate: null }),
      ],
      maturityTargets: [
        dated({ id: 1, companyId: 1, domainId: 1, targetScore: 3, targetDate: null, notes: "Target" }),
        dated({ id: 2, companyId: 2, domainId: 2, targetScore: 4, targetDate: null, notes: "Target" }),
      ],
      invitations: [],
      auditLogs: [],
    };
  }

  function reset() {
    state.authUserId = "clerk-super";
    state.dbHealthy = true;
    state.rows = seedRows();
    state.rows.criteria.forEach(q => { q.isIncluded = true; });
    state.rows.assessmentQuestions = state.rows.assessmentCycles.flatMap(cycle => {
      cycle.completedAt = cycle.status === "completed" ? cloneDate(now) : null;
      Object.assign(cycle, { questionsVersion: 1, questionsOrigin: "legacy_backfill", questionsLockedAt: cycle.status === "draft" ? null : cloneDate(now) });
      return state.rows.criteria.map(criterion => {
        const category = state.rows.categories.find(c => c.id === criterion.categoryId)!;
        const domain = state.rows.domains.find(d => d.id === category.domainId)!;
        return dated({ ...criterion, id: cycle.id * 10 + criterion.id, assessmentId: cycle.id, sourceCriterionId: criterion.id, domainId: domain.id, domainName: domain.name, domainDescription: domain.description, domainOrder: domain.orderIndex, categoryName: category.name, categoryOrder: category.orderIndex, isIncluded: true });
      });
    });
    for (const row of [...state.rows.scores, ...state.rows.criterionNotes]) row.assessmentQuestionId = row.assessmentId * 10 + row.criterionId;
    state.nextIds = Object.fromEntries(
      Object.entries(state.rows).map(([name, rows]) => [name, Math.max(0, ...rows.map((row) => row.id ?? 0)) + 1]),
    );
  }

  function compareValues(left: any, right: any) {
    if (left instanceof Date && right instanceof Date) return left.getTime() - right.getTime();
    if (left instanceof Date) return left.getTime() - new Date(right).getTime();
    if (right instanceof Date) return new Date(left).getTime() - right.getTime();
    return left < right ? -1 : left > right ? 1 : 0;
  }

  function matches(row: Row, predicate?: Predicate): boolean {
    if (!predicate) return true;
    if (predicate.kind === "email") return row[predicate.column.name].trim().toLowerCase() === predicate.value;
    if (predicate.kind === "unexpired") return row[predicate.column.name] > new Date();
    if (predicate.kind === "eq") return row[predicate.column.name] === predicate.value;
    if (predicate.kind === "and") return predicate.predicates.every((item) => matches(row, item));
    if (predicate.kind === "or") return predicate.predicates.some((item) => matches(row, item));
    if (predicate.kind === "inArray") return predicate.values.includes(row[predicate.column.name]);
    if (predicate.kind === "notEq") return row[predicate.column.name] !== predicate.value;
    return true;
  }

  function projectRow(row: Row, selection: any): Row {
    // A SELECT result retains its original values after a subsequent UPDATE.
    if (!selection) return { ...row };
    const projected: Row = {};
    for (const [key, value] of Object.entries(selection)) {
      const column = value as ColumnRef | { kind: string };
      if ("kind" in column && column.kind === "count") continue;
      projected[key] = row[(column as ColumnRef).name];
    }
    return projected;
  }

  class SelectBuilder {
    private tableName = "";
    private predicate: Predicate | undefined;
    private order: any;
    private limitCount: number | undefined;

    constructor(private selection?: any) {}

    from(table: TableRef) {
      this.tableName = table.__name;
      return this;
    }

    where(predicate: Predicate) {
      this.predicate = predicate;
      return this;
    }

    orderBy(order: any) {
      this.order = order;
      return this;
    }

    limit(count: number) {
      this.limitCount = count;
      return this;
    }

    for(mode: string) {
      if (this.tableName === "users" || this.tableName === "companies") {
        recordLock(this.tableName, mode, this.execute().map(row => row.id));
      }
      return this;
    }

    execute() {
      let rows = [...(state.rows[this.tableName] ?? [])].filter((row) => matches(row, this.predicate));
      if (this.order) {
        const column = this.order.kind === "orderDesc" ? this.order.column : this.order;
        rows.sort((a, b) => compareValues(a[column.name], b[column.name]));
        if (this.order.kind === "orderDesc") rows.reverse();
      }
      if (this.limitCount != null) rows = rows.slice(0, this.limitCount);
      if (this.selection && Object.values(this.selection).some((value: any) => value.kind === "count")) {
        return [{ count: rows.length }];
      }
      return rows.map((row) => projectRow(row, this.selection));
    }

    then<TResult1 = Row[], TResult2 = never>(
      onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
    }
  }

  class InsertBuilder {
    onConflictDoNothing() { return this; }
    private input: Row | Row[] = {};
    private insertedRows: Row[] | undefined;

    constructor(private table: TableRef) {}

    values(value: Row | Row[]) {
      this.input = value;
      return this;
    }

    private execute() {
      if (this.insertedRows) return this.insertedRows;
      const tableName = this.table.__name;
      const values = Array.isArray(this.input) ? this.input : [this.input];
      this.insertedRows = values.map((value) => {
        const row = {
          id: state.nextIds[tableName]++,
          createdAt: cloneDate(now),
          updatedAt: cloneDate(now),
          ...value,
        };
        if (tableName === "assessmentCycles" && row.status == null) row.status = "draft";
        if (tableName === "assessmentCycles") { row.questionsVersion ??= 1; row.questionsOrigin ??= "catalogue_copy"; row.questionsLockedAt ??= null; }
        if (tableName === "assessmentAssignees" && row.completedAt == null) row.completedAt = null;
        if (tableName === "actions") {
          if (row.status == null) row.status = "not_started";
          if (row.priority == null) row.priority = "medium";
          if (row.completedDate == null) row.completedDate = null;
        }
        state.rows[tableName].push(row);
        return row;
      });
      return this.insertedRows;
    }

    returning() {
      return Promise.resolve(this.execute());
    }

    then<TResult1 = Row[], TResult2 = never>(
      onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
    }
  }

  class UpdateBuilder {
    private updates: Row = {};
    private predicate: Predicate | undefined;
    private updatedRows: Row[] | undefined;

    constructor(private table: TableRef) {}

    set(updates: Row) {
      this.updates = updates;
      return this;
    }

    where(predicate: Predicate) {
      this.predicate = predicate;
      return this;
    }

    private execute() {
      if (this.updatedRows) return this.updatedRows;
      const rows = state.rows[this.table.__name] ?? [];
      this.updatedRows = rows
        .filter((row) => matches(row, this.predicate))
        .map((row) => {
          Object.assign(row, this.updates, { updatedAt: cloneDate(now) });
          if (row.completedAt?.text === "transaction_timestamp()") row.completedAt = cloneDate(now);
          return row;
        });
      return this.updatedRows;
    }

    returning() {
      return Promise.resolve(this.execute());
    }

    then<TResult1 = Row[], TResult2 = never>(
      onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
    }
  }

  class DeleteBuilder {
    constructor(private table: TableRef) {}

    where(predicate: Predicate) {
      const rows = state.rows[this.table.__name] ?? [];
      const remaining = rows.filter((row) => !matches(row, predicate));
      state.rows[this.table.__name] = remaining;
      return Promise.resolve([]);
    }
  }

  const db = {
    execute: vi.fn(),
    async transaction<T>(callback: (tx: any) => Promise<T>): Promise<T> {
      const before = structuredClone(state.rows);
      try { return await callback(db); } catch (error) { state.rows = before; throw error; }
    },
    select: (selection?: any) => new SelectBuilder(selection),
    insert: (table: TableRef) => new InsertBuilder(table),
    update: (table: TableRef) => new UpdateBuilder(table),
    delete: (table: TableRef) => new DeleteBuilder(table),
  };
  const pool = {
    query: vi.fn(async () => {
      if (!state.dbHealthy) throw new Error("database unavailable");
      return { rows: [{ result: 1 }] };
    }),
  };

  const eq = (column: ColumnRef, value: any): Predicate => ({ kind: "eq", column, value });
  const and = (...predicates: Predicate[]): Predicate => ({ kind: "and", predicates });
  const inArray = (column: ColumnRef, values: any[] | SelectBuilder): Predicate => ({
    kind: "inArray", column,
    values: values instanceof SelectBuilder ? values.execute().map(row => Object.values(row)[0]) : values,
  });
  const count = () => ({ kind: "count" });
  const sql = (strings: TemplateStringsArray, ...values: any[]) => {
    const text = String.raw({ raw: strings }, ...values.map((value) => value?.name ?? ""));
    if (text.includes("lower(btrim")) return { kind: "email", column: values[0], value: values[1] };
    if (text.includes("clock_timestamp()")) return { kind: "unexpired", column: values[0] };
    if (text.includes("!=")) return { kind: "notEq", column: values[0], value: "completed" };
    if (text.includes("desc")) return { kind: "orderDesc", column: values[0] };
    return { kind: "raw", text };
  };

  const assessmentQuestionsTable = makeTable("assessmentQuestions", ["id", "assessmentId", "sourceCriterionId", "categoryId", "domainId", "domainName", "domainDescription", "domainOrder", "categoryName", "categoryOrder", "name", "description", "baselineDescription", "excellenceDescription", "orderIndex", "isIncluded", "createdAt", "updatedAt"]);
  reset();

  const recordLock = vi.fn();
  return { state, reset, tables: { ...tables, assessmentQuestionsTable }, db, pool, eq, and, inArray, count, sql, clerkInvitationCreate, recordLock };
});

const getUser = vi.hoisted(() => vi.fn());
vi.mock("@clerk/express", () => ({
  clerkClient: { users: { getUser } },
  clerkMiddleware: () => (_req: any, _res: any, next: () => void) => next(),
  getAuth: () => ({ userId: mock.state.authUserId }),
  createClerkClient: () => ({
    invitations: {
      createInvitation: mock.clerkInvitationCreate,
    },
  }),
}));

vi.mock("drizzle-orm", () => ({
  eq: mock.eq,
  and: mock.and,
  or: (...predicates: Predicate[]) => ({ kind: "or", predicates }),
  isNull: (column: ColumnRef) => mock.eq(column, null),
  inArray: mock.inArray,
  count: mock.count,
  sql: mock.sql,
}));

vi.mock("../../../../lib/db/src/schema", () => mock.tables);
vi.mock("@workspace/db", async () => ({
  ...await vi.importActual("../../../../lib/db/src/questionSnapshots"),
  db: mock.db,
  pool: mock.pool,
  ...mock.tables,
}));

function signInAs(clerkUserId: string) {
  mock.state.authUserId = clerkUserId;
}

function questionInput(q: Row) {
  return { id: q.id, categoryId: q.categoryId, name: q.name, description: q.description, baselineDescription: q.baselineDescription, excellenceDescription: q.excellenceDescription, orderIndex: q.orderIndex, isIncluded: q.isIncluded };
}

describe("standard assessment catalogue", () => {
  beforeEach(() => mock.reset());
  const path = "/api/standard-assessment-questions";
  const getSet = async () => (await request(app).get(path).expect(200)).body;
  const saveSet = (set: Row, questions = set.questions) => request(app).put(path).send({ expectedVersion: set.version, questions });

  it("requires an active Super Admin for global reads and changes", async () => {
    const set = await getSet();
    expect(set.includedCount).toBe(3);
    for (const user of ["clerk-admin-a", "clerk-user-a", "clerk-admin-b", "clerk-user-b"]) {
      signInAs(user);
      await request(app).get(path).expect(403);
      expect((await saveSet(set)).status).toBe(403);
    }
    signInAs("clerk-super");
    mock.state.rows.users[0].isActive = false;
    await request(app).get(path).expect(403);
    expect((await saveSet(set)).status).toBe(403);
    signInAs("");
    await request(app).get(path).expect(401);
  });

  it("applies edited, added and removed questions to new assessments in every company only", async () => {
    const set = await getSet();
    const history = structuredClone({ questions: mock.state.rows.assessmentQuestions, scores: mock.state.rows.scores, notes: mock.state.rows.criterionNotes });
    const reportBefore = await request(app).get("/api/assessments/103/results").expect(200);
    const changed = set.questions.map(questionInput);
    changed[0] = { ...changed[0], name: "Future strategy wording", description: "Future description", baselineDescription: "Future baseline", excellenceDescription: "Future excellence", categoryId: 2, orderIndex: 0 };
    changed[1].isIncluded = false;
    changed.push({ ...changed[0], id: undefined, name: "New standard question", categoryId: 1 });
    const saved = await saveSet(set, changed);
    expect(saved.status, saved.text).toBe(200);
    expect(saved.body.includedCount).toBe(3);
    expect(mock.state.rows.criteria).toHaveLength(4);
    expect(mock.state.rows.criteria.find(q => q.id === 2)?.isIncluded).toBe(false);
    for (const [companyId, actor] of [[1, "clerk-super"], [2, "clerk-super"], [1, "clerk-admin-a"]] as const) {
      signInAs(actor);
      const created = await request(app).post("/api/assessments").send({ companyId, name: "QA TEST - Latest standard" }).expect(201);
      const questions = (await request(app).get(`/api/assessments/${created.body.id}/questions`).expect(200)).body.questions;
      expect(questions).toHaveLength(3);
      expect(questions.find((q: Row) => q.sourceCriterionId === 1)).toMatchObject({ name: "Future strategy wording", description: "Future description", baselineDescription: "Future baseline", excellenceDescription: "Future excellence", categoryName: "Execution", domainName: "Operations", orderIndex: 0 });
      expect(questions.some((q: Row) => q.sourceCriterionId === 2)).toBe(false);
      expect(questions.some((q: Row) => q.name === "New standard question")).toBe(true);
    }
    signInAs("clerk-super");
    expect(mock.state.rows.assessmentQuestions.filter(q => [101, 102, 103, 201, 202].includes(q.assessmentId))).toEqual(history.questions);
    expect(mock.state.rows.scores).toEqual(history.scores);
    expect(mock.state.rows.criterionNotes).toEqual(history.notes);
    expect((await request(app).get("/api/assessments/103/results").expect(200)).body).toEqual(reportBefore.body);
    for (const format of ["csv", "pdf", "xlsx"]) {
      const exported = await request(app).get(`/api/reports/company/1/export?template=operational_detail&format=${format}`).expect(200);
      const content = Buffer.isBuffer(exported.body) ? exported.body.toString() : exported.text;
      expect(content).toContain("Strategy criterion 1");
      expect(content).not.toContain("Future strategy wording");
      expect(content).not.toContain("Beta evidence note");
    }
    const domains = (await request(app).get("/api/domains").expect(200)).body;
    expect(domains.flatMap((d: Row) => d.categories.flatMap((c: Row) => c.criteria)).map((q: Row) => q.id)).not.toContain(2);
    const restored = await saveSet(saved.body, saved.body.questions.map((q: Row) => ({ ...q, isIncluded: true })));
    expect(restored.status).toBe(200);
    const next = await request(app).post("/api/assessments").send({ companyId: 2, name: "QA TEST - Restored standard" }).expect(201);
    expect((await request(app).get(`/api/assessments/${next.body.id}/questions`)).body.includedCount).toBe(4);
    expect(mock.state.rows.assessmentQuestions.filter(q => [101, 102, 103, 201, 202].includes(q.assessmentId))).toEqual(history.questions);
  });

  it("scores and completes new assessments against only the latest included standard questions", async () => {
    const set = await getSet();
    await saveSet(set, set.questions.map((q: Row) => ({ ...q, name: q.id === 1 ? "Revised standard planning" : q.name, isIncluded: q.id !== 2 }))).expect(200);
    const cycle = (await request(app).post("/api/assessments").send({ companyId: 1, name: "QA TEST - Standard completion" }).expect(201)).body;
    const questions = (await request(app).get(`/api/assessments/${cycle.id}/questions`).expect(200)).body.questions;
    expect(questions).toHaveLength(2);
    await request(app).patch(`/api/assessments/${cycle.id}`).send({ status: "active", expectedQuestionsVersion: 1 }).expect(200);
    await request(app).post("/api/scores").send({ assessmentId: cycle.id, questionsVersion: 1, scores: [{ assessmentQuestionId: questions[0].id, score: 2 }] }).expect(200);
    await request(app).patch(`/api/assessments/${cycle.id}`).send({ status: "completed", expectedQuestionsVersion: 1 }).expect(400);
    await request(app).post("/api/scores").send({ assessmentId: cycle.id, questionsVersion: 1, scores: questions.map((q: Row) => ({ assessmentQuestionId: q.id, score: 4 })) }).expect(200);
    const note = await request(app).post("/api/assessment-criterion-notes").send({ assessmentId: cycle.id, assessmentQuestionId: questions[0].id, questionsVersion: 1, note: "QA revised standard evidence" }).expect(201);
    expect(note.body.questionName).toBe("Revised standard planning");
    await request(app).patch(`/api/assessments/${cycle.id}`).send({ status: "completed", expectedQuestionsVersion: 1 }).expect(200);
    const results = (await request(app).get(`/api/assessments/${cycle.id}/results`).expect(200)).body;
    expect(results.aggregateScores.every((score: Row) => score.score === 4)).toBe(true);
  });

  it("rejects invalid or stale whole-catalogue changes atomically", async () => {
    const set = await getSet();
    const first = set.questions[0];
    const rest = set.questions.slice(1);
    for (const invalid of [{ id: 999 }, { id: 0.5 }, { categoryId: 999 }, { categoryId: 1.5 }, { orderIndex: 0.5 }, { orderIndex: -1 }, { name: " " }, { name: "x".repeat(501) }, { description: "x".repeat(5001) }, { companyId: 2 }, { isIncluded: "false" }]) {
      expect((await saveSet(set, [{ ...first, ...invalid }, ...rest])).status).toBe(400);
    }
    for (const questions of [[], rest, [...set.questions, first], set.questions.map((q: Row) => ({ ...q, isIncluded: false })), [{ ...first, name: "Must roll back" }, { ...rest[0], categoryId: 999 }, rest[1]]]) {
      expect((await saveSet(set, questions)).status).toBe(400);
    }
    expect((await saveSet({ ...set, version: "0".repeat(64) })).status).toBe(409);
    await request(app).put(path).send({ expectedVersion: set.version, questions: set.questions, companyId: 2 }).expect(400);
    expect(await getSet()).toEqual(set);
    expect(mock.state.rows.auditLogs).toEqual([]);
  });

  it("audits safe global metadata, preserves duplicate wording, and detects stale edits", async () => {
    const set = await getSet();
    expect((await saveSet(set)).body.version).toBe(set.version);
    expect(mock.state.rows.auditLogs).toEqual([]);
    const saved = await saveSet(set, [{ ...set.questions[0], name: "Private catalogue text", description: "Private guidance" }, ...set.questions.slice(1), { ...set.questions[0], id: undefined }]);
    expect(saved.status).toBe(200);
    expect(saved.body.questions).toHaveLength(4);
    expect((await saveSet(set)).status).toBe(409);
    expect(mock.state.rows.auditLogs).toHaveLength(1);
    expect(mock.state.rows.auditLogs[0]).toMatchObject({ actorUserId: 1, companyId: null, eventType: "catalogue.questions_changed", targetType: "question_catalogue", targetId: "standard", metadata: { addedCount: 1, includedCount: 4, changedFields: ["name", "description"] } });
    expect(JSON.stringify(mock.state.rows.auditLogs)).not.toMatch(/Private catalogue text|Private guidance/);
  });
});

describe("saved assessment questions", () => {
  beforeEach(() => mock.reset());
  const getSet = async (id = 101) => {
    const response = await request(app).get(`/api/assessments/${id}/questions`);
    expect(response.status).toBe(200);
    return response.body;
  };
  const saveSet = (questions: Row[], version = 1, id = 101) => request(app).put(`/api/assessments/${id}/questions`).send({ expectedQuestionsVersion: version, questions: questions.map(questionInput) });

  it("copies the catalogue at creation without editing other assessments", async () => {
    const created = await request(app).post("/api/assessments").send({ companyId: 2, name: "QA TEST - Questions" });
    expect(created.status).toBe(201);
    const set = await getSet(created.body.id);
    expect(set.companyId).toBe(2);
    expect(set.questions).toHaveLength(3);
    expect(set.signature).toBe((await getSet(101)).signature);
    mock.state.rows.criteria[0].name = "Future catalogue wording";
    expect((await getSet(created.body.id)).questions[0].name).toBe("Strategy criterion 1");
  });

  it("edits text/guidance/category, adds duplicate wording, removes/restores and audits atomically", async () => {
    const before = await getSet();
    const other = await getSet(102);
    const rows = before.questions.map(questionInput);
    rows[0] = { ...rows[0], name: "Custom strategy", description: "Full text", baselineDescription: "Custom baseline", excellenceDescription: "Custom excellence", categoryId: 2, orderIndex: 4 };
    rows[1].isIncluded = false;
    rows.push({ ...rows[0], id: undefined });
    const saved = await saveSet(rows);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ version: 2, customised: true, includedCount: 3 });
    expect(saved.body.questions.filter((q: Row) => q.name === "Custom strategy")).toHaveLength(2);
    expect(saved.body.questions.find((q: Row) => q.sourceCriterionId === null).domainName).toBe("Operations");
    expect((await getSet(102)).signature).toBe(other.signature);
    expect(mock.state.rows.criteria[0].name).toBe("Strategy criterion 1");
    expect(mock.state.rows.auditLogs.at(-1)).toMatchObject({ companyId: 1, eventType: "assessment.questions_changed", actorUserId: 1 });
    expect(JSON.stringify(mock.state.rows.auditLogs)).not.toContain("Custom baseline");
    const restored = await saveSet(saved.body.questions.map((q: Row) => ({ ...q, isIncluded: true })), 2);
    expect(restored.body.includedCount).toBe(4);
    expect((await saveSet(restored.body.questions, 3)).body.version).toBe(3);
  });

  it("rejects stale versions, foreign IDs, missing rows, invalid fields and partial writes", async () => {
    const set = await getSet();
    const inputs = set.questions.map(questionInput);
    expect((await saveSet(inputs, 999)).status).toBe(409);
    expect((await saveSet(inputs.slice(1))).status).toBe(400);
    expect((await saveSet([{ ...inputs[0], id: 2011 }, ...inputs.slice(1)])).status).toBe(400);
    expect((await saveSet([{ ...inputs[0], name: "Temporary edit" }, { ...inputs[1], categoryId: 999 }, inputs[2]])).status).toBe(400);
    expect((await getSet()).signature).toBe(set.signature);
    for (const invalid of [{ name: " " }, { orderIndex: 0.5 }, { categoryId: 1.5 }, { name: "x".repeat(501) }]) {
      expect((await saveSet([{ ...inputs[0], ...invalid }, ...inputs.slice(1)])).status).toBe(400);
    }
    expect((await request(app).put("/api/assessments/101/questions").send({ expectedQuestionsVersion: 1, questions: [{ ...inputs[0], companyId: 2 }, ...inputs.slice(1)] })).status).toBe(400);
    expect((await request(app).patch("/api/assessments/101").send({ questionsLockedAt: null })).status).toBe(400);
  });

  it("enforces Super Admin edits and assigned, same-company reads server-side", async () => {
    const set = await getSet();
    for (const role of ["clerk-admin-a", "clerk-user-a", "clerk-admin-b", "clerk-user-b"]) {
      signInAs(role);
      expect((await saveSet(set.questions)).status).toBe(403);
      expect((await request(app).post("/api/assessments/101/revisions").send({ name: "Revision", expectedQuestionsVersion: 1 })).status).toBe(403);
    }
    signInAs("clerk-user-a");
    expect((await request(app).get("/api/assessments/101/questions")).status).toBe(403);
    expect((await request(app).get("/api/assessments/101/results")).status).toBe(403);
    expect((await request(app).get("/api/assessments/102/questions")).status).toBe(200);
    expect((await request(app).get("/api/assessments/102/questions?includeRemoved=true")).status).toBe(403);
    expect((await request(app).get("/api/assessments/201/questions")).status).toBe(403);
    signInAs("clerk-admin-a");
    expect((await request(app).get("/api/assessments/101/questions")).status).toBe(200);
    expect((await request(app).get("/api/assessments/201/questions")).status).toBe(403);
  });

  it("locks active/answered/completed sets and revisions copy no responses or assignments", async () => {
    for (const id of [102, 103]) expect((await saveSet((await getSet(id)).questions, 1, id)).status).toBe(409);
    expect((await request(app).patch("/api/assessments/103").send({ status: "draft" })).status).toBe(409);
    const note = await request(app).post("/api/assessment-criterion-notes").send({ assessmentId: 101, criterionId: 1, note: "Draft evidence locks text" });
    expect(note.status).toBe(201);
    expect((await getSet()).canEdit).toBe(false);
    expect((await saveSet((await getSet()).questions)).status).toBe(409);
    const revision = await request(app).post("/api/assessments/103/revisions").send({ name: "QA TEST - Revision", expectedQuestionsVersion: 1 });
    expect(revision.status).toBe(201);
    expect(revision.body).toMatchObject({ companyId: 1, status: "draft", assignedUserIds: [], completedUserIds: [] });
    expect((await getSet(revision.body.id)).signature).toBe((await getSet(103)).signature);
    expect(mock.state.rows.scores.filter(r => r.assessmentId === revision.body.id)).toEqual([]);
    expect(mock.state.rows.criterionNotes.filter(r => r.assessmentId === revision.body.id)).toEqual([]);
  });

  it("returns unanswered active work to draft but rejects stale score submissions", async () => {
    expect((await request(app).patch("/api/assessments/102").send({ status: "draft", expectedQuestionsVersion: 1 })).status).toBe(200);
    const draft = await getSet(102);
    expect(draft).toMatchObject({ version: 2, canEdit: true });
    expect((await request(app).patch("/api/assessments/102").send({ status: "active", expectedQuestionsVersion: 2 })).status).toBe(200);
    signInAs("clerk-user-a");
    expect((await request(app).post("/api/scores").send({ assessmentId: 102, questionsVersion: 1, scores: [{ assessmentQuestionId: draft.questions[0].id, score: 2 }] })).status).toBe(409);
    expect(mock.state.rows.scores.filter(r => r.assessmentId === 102)).toEqual([]);
  });

  it("completes a customised assessment using only included questions, including custom evidence and exports", async () => {
    // The simulated completion transaction runs on 1 January 2026.
    Object.assign(mock.state.rows.assessmentCycles.find(c => c.id === 103)!, {
      createdAt: new Date("2025-12-01"), completedAt: new Date("2025-12-15"), updatedAt: new Date("2026-02-01"),
    });
    const set = await getSet();
    const saved = await saveSet([...set.questions.map((q: Row) => ({ ...q, isIncluded: false })), { categoryId: 1, name: "QA custom question", description: "Custom supporting text", baselineDescription: "QA baseline", excellenceDescription: "QA excellence", orderIndex: 0, isIncluded: true }]);
    expect(saved.status).toBe(200);
    const custom = saved.body.questions.find((q: Row) => q.sourceCriterionId === null);
    expect((await request(app).patch("/api/assessments/101").send({ status: "active", expectedQuestionsVersion: 2 })).status).toBe(200);
    expect((await request(app).patch("/api/assessments/101").send({ status: "completed", expectedQuestionsVersion: 2 })).status).toBe(400);
    for (const scores of [[{ criterionId: 1, score: 2 }], [{ assessmentQuestionId: 2011, score: 2 }], [{ assessmentQuestionId: custom.id, score: 4.5 }], [{ assessmentQuestionId: custom.id, score: 2 }, { assessmentQuestionId: custom.id, score: 2 }]]) {
      expect((await request(app).post("/api/scores").send({ assessmentId: 101, questionsVersion: 2, scores })).status).toBe(400);
    }
    expect(mock.state.rows.assessmentAssignees.filter(r => r.assessmentId === 101)).toEqual([]);
    expect((await request(app).post("/api/scores").send({ assessmentId: 101, questionsVersion: 2, scores: [{ assessmentQuestionId: custom.id, score: 4 }] })).status).toBe(200);
    const note = await request(app).post("/api/assessment-criterion-notes").send({ assessmentId: 101, questionsVersion: 2, assessmentQuestionId: custom.id, note: "Custom evidence" });
    expect(note.body).toMatchObject({ assessmentQuestionId: custom.id, criterionId: null, questionName: "QA custom question" });
    expect((await request(app).patch("/api/assessments/101").send({ status: "completed", expectedQuestionsVersion: 2 })).status).toBe(200);
    const results = await request(app).get("/api/assessments/101/results");
    expect(results.body.aggregateScores).toEqual(expect.arrayContaining([expect.objectContaining({ domainId: 1, score: 4 }), expect.objectContaining({ domainId: 2, score: null })]));
    for (const format of ["csv", "pdf", "xlsx"]) {
      const response = await request(app).get(`/api/reports/company/1/export?template=operational_detail&format=${format}`);
      expect(response.status).toBe(200);
      const content = Buffer.isBuffer(response.body) ? response.body.toString() : response.text;
      expect(content).toContain("QA custom question");
      expect(content).toContain("QA baseline");
      expect(content).not.toContain("Beta evidence note");
    }
  });

  it("excludes empty sets from activation and keeps questionnaire cohorts separate", async () => {
    const set = await getSet();
    expect((await saveSet(set.questions.map((q: Row) => ({ ...q, isIncluded: false })))).status).toBe(200);
    expect((await request(app).patch("/api/assessments/101").send({ status: "active", expectedQuestionsVersion: 2 })).status).toBe(400);
    mock.state.rows.assessmentQuestions.find(q => q.assessmentId === 202)!.name = "Different questionnaire";
    const programme = await request(app).get("/api/reports/programme");
    expect(programme.status).toBe(200);
    expect(programme.body.questionSetCohorts).toHaveLength(2);
    expect(programme.body.heatmap).toHaveLength(1);
    const other = programme.body.questionSetCohorts.find((c: Row) => c.signature !== programme.body.selectedQuestionSetSignature);
    const filtered = await request(app).get(`/api/reports/programme?questionSetSignature=${other.signature}`);
    expect(filtered.body.heatmap).toHaveLength(1);
    expect(filtered.body.heatmap[0].companyId).not.toBe(programme.body.heatmap[0].companyId);
  });
});

afterEach(() => {
  delete process.env.CLERK_SECRET_KEY;
  delete process.env.PUBLIC_APP_URL;
});

describe("invitation management", () => {
  beforeEach(() => {
    mock.reset();
    getUser.mockReset().mockImplementation(async (id) => ({
      id, emailAddresses: [{ emailAddress: " NEW@example.test ", verification: { status: "verified" } }],
    }));
  });
  const path = "/api/invitations";
  const recipient = { email: "new@example.test", role: "company_user", companyId: 1 };
  async function issue() {
    signInAs("clerk-admin-a");
    const { body } = await request(app).post(path).send(recipient).expect(201);
    signInAs("new-identity");
    return body.token as string;
  }
  const accept = (token: string) => request(app).post(path + "/accept").send({ token, email: recipient.email });

  it("requires a verified address on the authenticated identity, not the request", async () => {
    const token = await issue();
    for (const [emailAddress, status] of [["new+other@example.test", "verified"], [recipient.email, "unverified"]]) {
      getUser.mockResolvedValueOnce({ id: "new-identity", emailAddresses: [{ emailAddress, verification: { status } }] });
      await accept(token).expect(403);
    }
    getUser.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("unavailable"));
    await accept(token).expect(503);
    await accept(token).expect(503);
    expect(mock.state.rows.invitations[0].status).toBe("pending");
    const joined = await accept(token).expect(200);
    expect(joined.body).toMatchObject({ ...recipient, clerkUserId: "new-identity" });
    await accept(token).expect(409);
  });

  it("never transfers, reactivates or duplicates a membership", async () => {
    const token = await issue();
    signInAs(mock.state.rows.users[4].clerkUserId);
    await accept(token).expect(409);
    const user = mock.state.rows.users[4];
    expect(user.companyId).toBe(2);
    user.isActive = false;
    await accept(token).expect(403);
    signInAs("new-identity");
    user.email = " New@example.test ";
    await accept(token).expect(409);
    expect(mock.state.rows.invitations[0].status).toBe("pending");
    expect(mock.state.rows.users[4].isActive).toBe(false);
  });

  it("rejects legacy links, expiry, revoked issuers and archived destinations", async () => {
    const token = await issue();
    const inv = mock.state.rows.invitations[0];
    const { token: digest, expiresAt } = inv;
    inv.token = token;
    await accept(token).expect(404);
    inv.token = digest;
    inv.expiresAt = new Date(0);
    await accept(token).expect(409);
    mock.state.rows.invitations[0].expiresAt = expiresAt;
    mock.state.rows.users[1].role = "company_user";
    await accept(token).expect(403);
    mock.state.rows.users[1].role = "company_admin";
    mock.state.rows.companies[0].isActive = false;
    await accept(token).expect(409);
    signInAs("clerk-super");
    await request(app).post(path).send({ ...recipient, email: "other@example.test" }).expect(409);
    expect(mock.state.rows.invitations[0].status).toBe("pending");
  });

  it("refuses duplicate pending recipients and cancelled invitations", async () => {
    const token = await issue();
    signInAs("clerk-super");
    await request(app).post(path).send({ ...recipient, email: " NEW@example.test " }).expect(409);
    const { id } = mock.state.rows.invitations[0];
    await request(app).post(`${path}/${id}/cancel`).expect(200);
    signInAs("new-identity");
    await accept(token).expect(409);
    expect(mock.state.rows.auditLogs.map(row => row.eventType)).toEqual(["invitation.created", "invitation.cancelled"]);
  });

  it("never exposes a token in lists or to a different tenant", async () => {
    const { body } = await request(app).post(path).send(recipient).expect("Cache-Control", "no-store").expect(201);
    expect(body.token).toMatch(/^[a-f0-9]{64}$/);
    expect(Math.abs(Date.parse(body.expiresAt) - Date.now() - 7 * 86400000)).toBeLessThan(5000);
    expect(mock.state.rows.invitations[0].token).not.toEqual(body.token);
    const globalList = await request(app).get(path).expect(200);
    expect(globalList.body[0]).not.toHaveProperty("token");
    expect(JSON.stringify(mock.state.rows.auditLogs)).not.toContain(body.token);
    signInAs("clerk-admin-a");
    const list = await request(app).get(path).expect(200);
    expect(list.body).toEqual([expect.objectContaining(recipient)]);
    expect(list.body[0]).not.toHaveProperty("token");
    signInAs("clerk-admin-b");
    await request(app).get(path).expect(200, []);
    await request(app).post(`${path}/${body.id}/cancel`).expect(404);
    signInAs("clerk-admin-a");
    await request(app).post(`${path}/${body.id}/cancel`).expect(200);
    await request(app).get(path).expect(200, []);
  });

  it("denies management without an active administrator", async () => {
    for (const id of ["clerk-user-a", "unmapped"]) {
      signInAs(id);
      await request(app).get(path).expect(403);
      await request(app).post(path).send(recipient).expect(403);
      await request(app).post(path + "/1/cancel").expect(403);
    }
    signInAs("");
    await request(app).post(path + "/accept").expect(401);
  });
});

describe("health checks", () => {
beforeEach(() => {
  mock.reset();
  mock.clerkInvitationCreate.mockClear();
});

  it("reports healthy database connectivity without exposing sensitive configuration", async () => {
    mock.state.dbHealthy = true;
    process.env.GITHUB_SHA = "abcdef1234567890abcdef1234567890abcdef12";

    const response = await request(app).get("/api/healthz");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "ok",
      commit: "abcdef123456",
      database: { status: "ok" },
    });
    expect(response.body.checkedAt).toEqual(expect.any(String));
    expect(JSON.stringify(response.body)).not.toContain("DATABASE_URL");
    expect(JSON.stringify(response.body)).not.toContain("postgres");

    delete process.env.GITHUB_SHA;
  });

  it("reports degraded status when the database ping fails", async () => {
    mock.state.dbHealthy = false;

    const response = await request(app).get("/api/healthz");

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      status: "degraded",
      database: { status: "degraded" },
    });
  });
});

describe("company archive", () => {
  beforeEach(() => mock.reset());

  it("preserves COMPANY_ARCHIVED when a tenant score save queues behind archive", async () => {
    signInAs("clerk-user-a");
    const transaction = mock.db.transaction;
    const queued = vi.spyOn(mock.db, "transaction").mockImplementationOnce(callback => {
      // Authentication saw an active company, but archive committed before the save.
      mock.state.rows.companies[0].isActive = false;
      return transaction(callback);
    });
    try {
      const response = await request(app).post("/api/scores")
        .send({ assessmentId: 102, scores: [{ criterionId: 1, score: 2 }] }).expect(409);
      expect(response.body.code).toBe("COMPANY_ARCHIVED");
    } finally {
      queued.mockRestore();
    }
  });

  it("denies tenant data without membership or an active destination", async () => {
    signInAs("unmapped");
    await request(app).get("/api/domains").expect(403);
    signInAs("clerk-user-a");
    mock.state.rows.users[2].companyId = null;
    await request(app).get("/api/domains").expect(403);
  });

  it("permanently expires only this company's pending links without changing user flags", async () => {
    signInAs("clerk-super");
    mock.state.rows.users[2].isActive = false;
    const flags = mock.state.rows.users.map(u => u.isActive);
    for (const companyId of [1, 2]) {
      await request(app).post("/api/invitations").send({ companyId, role: "company_user", email: "new" + companyId + "@example.test" }).expect(201);
    }
    await request(app).patch("/api/companies/1").send({ isActive: false }).expect(200);
    expect(mock.state.rows.invitations.map(i => i.status)).toEqual(["expired", "pending"]);
    expect(mock.state.rows.auditLogs.at(-1)).toMatchObject({ eventType: "company.archived", metadata: { invitationsExpired: 1 } });
    expect(mock.state.rows.users.map(u => u.isActive)).toEqual(flags);
    await request(app).patch("/api/companies/1").send({ isActive: true }).expect(200);
    expect(mock.state.rows.invitations[0].status).toBe("expired");
    signInAs("clerk-user-a");
    await request(app).get("/api/users/me").expect(403);
  });

  it.each(["archive", "cleanup"])("rolls back %s on audit failure", async operation => {
    signInAs("clerk-super");
    await request(app).post("/api/invitations").send({ companyId: 1, role: "company_user", email: "new@example.test" }).expect(201);
    const before = structuredClone(mock.state.rows);
    const failure = vi.spyOn(mock.db, "insert").mockImplementation(() => { throw new Error("audit failed"); });
    try {
      const attempt = operation === "archive" ? request(app).patch("/api/companies/1").send({ isActive: false })
        : request(app).post("/api/companies/1/cleanup").send({ confirmCompanyName: "Acme Precision", dryRun: false });
      await attempt.expect(500);
      expect(mock.state.rows).toEqual(before);
    } finally {
      failure.mockRestore();
    }
  });

  it("does not deactivate a global role even with a stale company link", async () => {
    signInAs("clerk-super");
    mock.state.rows.users[2].role = "super_admin";
    const result = await request(app).post("/api/companies/1/cleanup")
      .send({ confirmCompanyName: "Acme Precision", dryRun: false }).expect(200);
    expect(result.body.usersDeactivated).toBe(1);
    expect(mock.state.rows.users[2].isActive).toBe(true);
  });

  it("locks the company before actor and assignee in ascending user ID order", async () => {
    signInAs("clerk-admin-a");
    mock.state.rows.users[1].id = 10;
    mock.recordLock.mockClear();
    await request(app).post("/api/assessments/101/assign").send({ userIds: [3] }).expect(200);
    expect(mock.recordLock.mock.calls).toEqual([["companies", "share", [1]], ["users", "share", [3, 10]]]);
    mock.recordLock.mockClear();
    await request(app).patch("/api/actions/1").send({ assignedUserId: 3 }).expect(200);
    expect(mock.recordLock.mock.calls).toEqual([["companies", "share", [1]], ["users", "share", [3, 10]]]);
  });

  it("blocks global writes to archived records", async () => {
    signInAs("clerk-super");
    await request(app).patch("/api/companies/1").send({ isActive: false }).expect(200);
    const before = structuredClone(mock.state.rows);
    const attempts = [
      request(app).patch("/api/companies/1").send({ name: "Edited" }),
      request(app).patch("/api/companies/1").send({ isActive: true, name: "Edited" }),
      request(app).patch("/api/users/3").send({ isActive: false }),
      request(app).patch("/api/users/2").send({ companyId: 2 }),
      request(app).patch("/api/users/4").send({ companyId: 1 }),
      request(app).post("/api/assessments/101/assign").send({ userIds: [3] }),
      request(app).post("/api/actions").send({ companyId: 1, title: "New", priority: "high", domainId: 1 }),
      request(app).patch("/api/actions/1").send({ status: "completed" }),
      request(app).delete("/api/actions/1"),
      request(app).put("/api/targets/1/1").send({ targetScore: 2 }),
      request(app).patch("/api/assessments/102").send({ name: "Edited" }),
      request(app).post("/api/assessment-criterion-notes").send({ assessmentId: 103, criterionId: 2, note: "Edited" }),
    ];
    for (const attempt of attempts) expect.soft((await attempt).status, attempt.url).toBe(409);
    expect(mock.state.rows).toEqual(before);
  });

  it.each(["clerk-user-a", "clerk-admin-a"])("freezes an existing %s session and restores only active members", async actor => {
    signInAs(actor);
    await request(app).get("/api/users/me/role").expect(200);
    signInAs("clerk-super");
    await request(app).patch("/api/companies/1").send({ isActive: false }).expect(200);
    signInAs(actor);
    for (const path of ["users/me", "users/me/role", "domains", "companies/1", "assessments/102", "actions"]) {
      await request(app).get("/api/" + path).expect(403);
    }
    signInAs("clerk-admin-b");
    await request(app).get("/api/companies/2").expect(200);
    signInAs("clerk-super");
    await request(app).patch("/api/companies/1").send({ isActive: true }).expect(200);
    signInAs(actor);
    await request(app).get("/api/users/me/role").expect(200);
  });

  it("preserves explicit history but removes archived work from current totals", async () => {
    signInAs("clerk-super");
    await request(app).patch("/api/companies/1").send({ isActive: false }).expect(200);
    for (const path of ["companies/1", "assessments/103", "reports/company/1", "actions/1"]) {
      await request(app).get("/api/" + path).expect(200);
    }
    const report = await request(app).get("/api/reports/superadmin").expect(200);
    expect(report.body).toMatchObject({ totalCompanies: 1, totalAssessments: 2, totalUsers: 3, companySummaries: [{ companyId: 2 }] });
    const programme = await request(app).get("/api/reports/programme").expect(200);
    expect(programme.body.kpis.participatingCompanies).toBe(1);
    for (const path of ["users", "actions", "assessments"]) {
      const response = await request(app).get("/api/" + path).expect(200);
      expect(response.body.some((row: Row) => row.companyId === 1), path).toBe(false);
      expect(response.body.some((row: Row) => row.companyId === 2), path).toBe(true);
      const history = await request(app).get("/api/" + path).query({ companyId: 1 }).expect(200);
      expect(history.body.some((row: Row) => row.companyId === 1), path).toBe(true);
    }
  });
});

describe("tenant isolation and role permissions", () => {
  beforeEach(() => {
    mock.reset();
  });

  it("allows only Super Admins to list all companies", async () => {
    const archivedCompany = mock.state.rows.companies.find((company) => company.id === 2);
    expect(archivedCompany).toBeTruthy();
    archivedCompany!.isActive = false;

    signInAs("clerk-super");
    const superAdminResponse = await request(app).get("/api/companies");
    expect(superAdminResponse.status).toBe(200);
    expect(superAdminResponse.body.map((company: any) => company.id)).toEqual([1]);

    const archivedResponse = await request(app).get("/api/companies?isActive=false");
    expect(archivedResponse.status).toBe(200);
    expect(archivedResponse.body.map((company: any) => company.id)).toEqual([2]);

    signInAs("clerk-admin-a");
    expect((await request(app).get("/api/companies")).status).toBe(403);

    signInAs("clerk-user-a");
    expect((await request(app).get("/api/companies")).status).toBe(403);
  });

  it("allows only Super Admins to soft-clean companies with exact-name confirmation", async () => {
    mock.state.rows.invitations.push({
      id: 1,
      email: "pending-user@example.test",
      role: "company_user",
      companyId: 1,
      token: "pending-invitation-token",
      status: "pending",
      invitedById: 1,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      expiresAt: new Date("2026-02-01T00:00:00.000Z"),
    });

    signInAs("clerk-admin-a");
    const forbiddenResponse = await request(app)
      .post("/api/companies/1/cleanup")
      .send({ confirmCompanyName: "Acme Precision" });
    expect(forbiddenResponse.status).toBe(403);

    signInAs("clerk-super");
    const mismatchResponse = await request(app)
      .post("/api/companies/1/cleanup")
      .send({ confirmCompanyName: "Wrong Company" });
    expect(mismatchResponse.status).toBe(400);
    expect(mismatchResponse.body.error).toContain("confirmation");

    const dryRunResponse = await request(app)
      .post("/api/companies/1/cleanup")
      .send({ confirmCompanyName: "Acme Precision", dryRun: true });
    expect(dryRunResponse.status).toBe(200);
    expect(dryRunResponse.body).toMatchObject({
      companyId: 1,
      companyName: "Acme Precision",
      dryRun: true,
      companyArchived: false,
      usersDeactivated: 0,
      invitationsExpired: 0,
      counts: {
        users: 2,
        activeUsers: 2,
        pendingInvitations: 1,
        assessments: 3,
        scores: 3,
        evidenceNotes: 1,
        actions: 1,
      },
    });
    expect(mock.state.rows.companies.find((company) => company.id === 1)?.isActive).toBe(true);
    expect(mock.state.rows.users.filter((user) => user.companyId === 1 && user.isActive)).toHaveLength(2);
    expect(mock.state.rows.invitations.find((invitation) => invitation.id === 1)?.status).toBe("pending");

    const cleanupResponse = await request(app)
      .post("/api/companies/1/cleanup")
      .send({ confirmCompanyName: "Acme Precision" });
    expect(cleanupResponse.status).toBe(200);
    expect(cleanupResponse.body).toMatchObject({
      companyId: 1,
      dryRun: false,
      companyArchived: true,
      usersDeactivated: 2,
      invitationsExpired: 1,
      preserved: {
        assessments: 3,
        scores: 3,
        evidenceNotes: 1,
        actions: 1,
      },
    });
    expect(mock.state.rows.companies.find((company) => company.id === 1)?.isActive).toBe(false);
    expect(mock.state.rows.users.filter((user) => user.companyId === 1 && user.isActive)).toHaveLength(0);
    expect(mock.state.rows.users.find((user) => user.role === "super_admin")?.isActive).toBe(true);
    expect(mock.state.rows.invitations.find((invitation) => invitation.id === 1)?.status).toBe("expired");
    expect(mock.state.rows.assessmentCycles.filter((assessment) => assessment.companyId === 1)).toHaveLength(3);
    expect(mock.state.rows.scores.filter((score) => score.assessmentId === 103)).toHaveLength(3);
    expect(mock.state.rows.actions.filter((action) => action.companyId === 1)).toHaveLength(1);
    expect(mock.state.rows.auditLogs.some((log) => log.eventType === "company.cleanup_archived" && log.companyId === 1)).toBe(true);

    signInAs("clerk-admin-a");
    const inactiveUserResponse = await request(app).get("/api/companies/1/dashboard");
    expect(inactiveUserResponse.status).toBe(403);
    expect(inactiveUserResponse.body.error).toContain("inactive");
  });

  it("allows Super Admins to invite global Super Admin users only as unscoped users", async () => {
    signInAs("clerk-super");
    const response = await request(app)
      .post("/api/invitations")
      .send({ email: "new-super@example.test", role: "super_admin", companyId: 1 });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      email: "new-super@example.test",
      role: "super_admin",
      companyId: null,
      status: "pending",
    });
  });

  it("blocks Company Admins from inviting Super Admins or cross-company users", async () => {
    signInAs("clerk-admin-a");
    const escalationResponse = await request(app)
      .post("/api/invitations")
      .send({ email: "new-super@example.test", role: "super_admin" });
    expect(escalationResponse.status).toBe(403);

    const crossCompanyResponse = await request(app)
      .post("/api/invitations")
      .send({ email: "new-user@example.test", role: "company_user", companyId: 2 });
    expect(crossCompanyResponse.status).toBe(403);

    const scopedResponse = await request(app)
      .post("/api/invitations")
      .send({ email: "new-user@example.test", role: "company_user", companyId: 1 });
    expect(scopedResponse.status).toBe(201);
    expect(scopedResponse.body).toMatchObject({
      email: "new-user@example.test",
      role: "company_user",
      companyId: 1,
    });
  });

  it("requires Super Admins to choose a company for company-scoped invitations", async () => {
    signInAs("clerk-super");
    const response = await request(app)
      .post("/api/invitations")
      .send({ email: "new-admin@example.test", role: "company_admin" });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain("Company is required");
  });

  it("filters assessment listings for Company Admins and Company Users to their own company", async () => {
    signInAs("clerk-admin-a");
    const adminResponse = await request(app).get("/api/assessments").query({ companyId: 2 });
    expect(adminResponse.status).toBe(200);
    expect(adminResponse.body.map((assessment: any) => assessment.companyId)).toEqual([1, 1, 1]);

    signInAs("clerk-user-a");
    const userResponse = await request(app).get("/api/assessments").query({ companyId: 2 });
    expect(userResponse.status).toBe(200);
    expect(userResponse.body.map((assessment: Row) => [assessment.companyId, assessment.id])).toEqual([[1, 102], [1, 103]]);
  });

  it("blocks cross-company reads and mutations for Company Admins and Company Users", async () => {
    signInAs("clerk-admin-a");
    expect((await request(app).get("/api/companies/2")).status).toBe(403);
    expect((await request(app).patch("/api/assessments/201").send({ status: "completed" })).status).toBe(403);
    expect((await request(app).post("/api/assessments").send({ companyId: 2, name: "Cross-company draft" })).status).toBe(403);
    expect((await request(app).post("/api/assessments/201/assign").send({ userIds: [3] })).status).toBe(403);
    expect((await request(app).get("/api/actions/2")).status).toBe(403);

    signInAs("clerk-user-a");
    expect((await request(app).get("/api/assessments/201")).status).toBe(403);
    expect((await request(app).post("/api/scores").send({ assessmentId: 201, scores: [{ criterionId: 1, score: 2 }] })).status).toBe(403);
  });

  it("prevents assigning users from another company to an assessment", async () => {
    signInAs("clerk-admin-a");
    const response = await request(app).post("/api/assessments/102/assign").send({ userIds: [5] });
    expect(response.status).toBe(400);
    expect(response.body.error).toContain("assessment company");
  });

  it("enforces invitation role and company scope for Super Admin and Company Admin setup", async () => {
    signInAs("clerk-admin-a");
    expect(
      (await request(app).post("/api/invitations").send({ email: "new-super@example.test", role: "super_admin" })).status,
    ).toBe(403);
    expect(
      (await request(app).post("/api/invitations").send({ email: "admin-b-new@example.test", role: "company_admin", companyId: 2 })).status,
    ).toBe(403);

    const companyUserInvite = await request(app)
      .post("/api/invitations")
      .send({ email: "new-user-a@example.test", role: "company_user", companyId: 1 });
    expect(companyUserInvite.status).toBe(201);
    expect(companyUserInvite.body.companyId).toBe(1);

    signInAs("clerk-super");
    const missingCompanyResponse = await request(app)
      .post("/api/invitations")
      .send({ email: "missing-company@example.test", role: "company_admin" });
    expect(missingCompanyResponse.status).toBe(400);

    const superInvite = await request(app)
      .post("/api/invitations")
      .send({ email: "global-super@example.test", role: "super_admin", companyId: 1 });
    expect(superInvite.status).toBe(201);
    expect(superInvite.body.companyId).toBeNull();

    const adminInvite = await request(app)
      .post("/api/invitations")
      .send({ email: "admin-b-new@example.test", role: "company_admin", companyId: 2 });
    expect(adminInvite.status).toBe(201);
    expect(adminInvite.body.companyId).toBe(2);
  });

  it("allows Super Admins to manage users globally while preserving company-admin scope", async () => {
    signInAs("clerk-super");
    const globalUsers = await request(app).get("/api/users");
    expect(globalUsers.status).toBe(200);
    expect(globalUsers.body.map((user: any) => user.id).sort()).toEqual([1, 2, 3, 4, 5]);

    const blocked = await request(app)
      .patch("/api/users/3")
      .send({ role: "company_admin", companyId: 2 });
    expect(blocked.status).toBe(409);
    expect(mock.state.rows.users.find(u => u.id === 3)).toMatchObject({ companyId: 1, role: "company_user" });

    mock.state.rows.users.push({ ...mock.state.rows.users[1], id: 6, clerkUserId: "new-admin", email: "new@example.test" });
    const reassignment = await request(app)
      .patch("/api/users/6")
      .send({ role: "company_admin", companyId: 2 });
    expect(reassignment.status).toBe(200);
    expect(reassignment.body.role).toBe("company_admin");
    expect(reassignment.body.companyId).toBe(2);

    signInAs("clerk-admin-b");
    const scopedUsers = await request(app).get("/api/users");
    expect(scopedUsers.status).toBe(200);
    expect(scopedUsers.body.map((user: any) => user.companyId)).toEqual([2, 2, 2]);

    const crossCompanyUpdate = await request(app).patch("/api/users/3").send({ isActive: false });
    expect(crossCompanyUpdate.status).toBe(404);
  });

  it("prevents removing the final active Super Admin", async () => {
    signInAs("clerk-super");

    const deactivateResponse = await request(app).patch("/api/users/1").send({ isActive: false });
    expect(deactivateResponse.status).toBe(409);

    const demoteResponse = await request(app).patch("/api/users/1").send({ role: "company_admin", companyId: 1 });
    expect(demoteResponse.status).toBe(409);
    expect(demoteResponse.body.error).toContain("final active Super Admin");
  });

  it("requires a usable backup before self-demotion and audits the original authority", async () => {
    signInAs("clerk-super");
    const backup = mock.state.rows.users[1];
    Object.assign(backup, { role: "super_admin", companyId: null, email: " USER-A@EXAMPLE.TEST " });
    const demote = () => request(app).patch("/api/users/1").send({ role: "company_admin", companyId: 1 });
    await demote().expect(409);
    backup.email = "backup@example.test";
    await demote().expect(200);
    expect(mock.state.rows.auditLogs).toMatchObject([
      { actorRole: "super_admin", eventType: "user.role_changed", metadata: { previousRole: "super_admin", nextRole: "company_admin" } },
      { actorRole: "super_admin", eventType: "user.company_changed", metadata: { previousCompanyId: null, nextCompanyId: 1 } },
    ]);
  });

  it("retires invitation-based password reset even for administrators", async () => {
    signInAs("clerk-super");
    await request(app).post("/api/users/3/password-reset").expect(404);
    expect(mock.clerkInvitationCreate).not.toHaveBeenCalled();
  });

  it("distinguishes recovered membership from an unmapped first sign-in without registering either", async () => {
    signInAs("clerk-user-a");
    await request(app).get("/api/users/me/role").expect(200).expect(({ body }) => {
      expect(body).toMatchObject({ userId: 3, companyId: 1, role: "company_user" });
    });
    signInAs("new-identity");
    await request(app).get("/api/users/me/role").expect(404);
    expect(mock.state.rows.users).toHaveLength(5);
    expect(mock.state.rows.invitations).toHaveLength(0);
  });

  it("denies self-deactivation, company transfers and privilege changes by company roles", async () => {
    signInAs("clerk-admin-a");
    await request(app).patch("/api/users/2").send({ isActive: false }).expect(409);
    await request(app).patch("/api/users/3").send({ companyId: 2, firstName: "Changed" }).expect(403);
    await request(app).patch("/api/users/3").send({ role: "super_admin" }).expect(403);
    signInAs("clerk-user-a");
    await request(app).patch("/api/users/3").send({ role: "company_admin" }).expect(403);
    expect(mock.state.rows.users.find(u => u.id === 3)).toMatchObject({ firstName: "User", role: "company_user", companyId: 1 });
  });

  it("rejects inconsistent destinations, archived companies and ambiguous emails", async () => {
    signInAs("clerk-super");
    const patch = (data: Row) => request(app).patch("/api/users/2").send(data);
    await patch({ role: "super_admin", companyId: 2 }).expect(400);
    await patch({ companyId: null }).expect(400);
    mock.state.rows.companies[1].isActive = false;
    await patch({ companyId: 2 }).expect(409);
    mock.state.rows.users[3].email = " ADMIN-A@EXAMPLE.TEST ";
    await patch({ role: "super_admin", companyId: null }).expect(409);
  });

  it("refuses transfers and promotions out of an archived company", async () => {
    signInAs("clerk-super");
    mock.state.rows.companies[0].isActive = false;
    await request(app).patch("/api/users/2").send({ companyId: 2 }).expect(409);
    await request(app).patch("/api/users/2").send({ role: "super_admin", companyId: null }).expect(409);
    expect(mock.state.rows.users[1]).toMatchObject({ role: "company_admin", companyId: 1 });
  });

  it("blocks moving or promoting an author even without assignments or scores", async () => {
    signInAs("clerk-super");
    for (const change of [{ companyId: 2 }, { companyId: null, role: "super_admin" }]) {
      const response = await request(app).patch("/api/users/2").send(change).expect(409);
      expect(response.body.error).toMatch(/retain.*history.*separate membership/i);
    }
    expect(mock.state.rows.users[1]).toMatchObject({ companyId: 1, role: "company_admin" });
    expect(mock.state.rows.auditLogs).toHaveLength(0);
  });

  it("blocks historical scores without an open assignment but allows same-company role edits", async () => {
    signInAs("clerk-super");
    mock.state.rows.actions[0].status = "completed";
    mock.state.rows.assessmentAssignees = mock.state.rows.assessmentAssignees.filter(row => row.assessmentId !== 102);
    const response = await request(app).patch("/api/users/3").send({ companyId: 2 }).expect(409);
    expect(response.body.error).toMatch(/retain.*history.*separate membership/i);
    await request(app).patch("/api/users/3").send({ companyId: 1, role: "company_admin" }).expect(200);
    expect(mock.state.rows.users[2]).toMatchObject({ companyId: 1, role: "company_admin" });
  });

  it("blocks a submitted assignment until the cycle closes, then checks open actions", async () => {
    signInAs("clerk-super");
    const move = () => request(app).patch("/api/users/3").send({ companyId: 2 });
    mock.state.rows.scores = mock.state.rows.scores.filter(row => row.userId !== 3);
    mock.state.rows.actions[0].status = "completed";
    await move().expect(409);
    mock.state.rows.assessmentAssignees[0].completedAt = new Date();
    const response = await move().expect(409);
    expect(response.body.error).toMatch(/retain.*history.*separate membership/i);
    mock.state.rows.assessmentCycles.find(row => row.id === 102)!.status = "completed";
    mock.state.rows.actions[0].status = "on_hold";
    await move().expect(409);
    mock.state.rows.actions[0].status = "completed";
    const history = structuredClone(mock.state.rows.assessmentAssignees);
    await move().expect(200);
    expect(mock.state.rows.assessmentAssignees).toEqual(history);
    expect(mock.state.rows.actions[0]).toMatchObject({ companyId: 1, assignedUserId: 3 });
  });
});

describe("company info", () => {
  beforeEach(() => {
    mock.reset();
  });

  it("rejects unknown current challenge values", async () => {
    signInAs("clerk-admin-a");
    const response = await request(app)
      .patch("/api/companies/1")
      .send({ currentChallenges: ["High employee turnover", "Not a controlled challenge"] });

    expect(response.status).toBe(400);
  });

  it("allows Super Admins to view and update any company info", async () => {
    signInAs("clerk-super");

    const readResponse = await request(app).get("/api/companies/2");
    expect(readResponse.status).toBe(200);
    expect(readResponse.body.currentChallenges).toContain("Production under-utilisation");
    expect(readResponse.body.stakeholderEngagement).toHaveLength(5);

    const updateResponse = await request(app)
      .patch("/api/companies/2")
      .send({
        currentStatusDescription: "Super Admin updated current status.",
        currentChallenges: ["Long lead times", "Low Profitability"],
        stakeholderEngagement: [
          {
            stakeholder: "Operations sponsor",
            engagementTopic: "Throughput review",
            contact: "ops@example.test",
            dateOfContact: "2026-01-08",
          },
        ],
      });

    expect(updateResponse.status).toBe(200);
    expect(updateResponse.body.currentStatusDescription).toBe("Super Admin updated current status.");
    expect(updateResponse.body.currentChallenges).toEqual(["Long lead times", "Low Profitability"]);
    expect(updateResponse.body.stakeholderEngagement).toHaveLength(5);
    expect(updateResponse.body.stakeholderEngagement[0]).toEqual({
      stakeholder: "Operations sponsor",
      engagementTopic: "Throughput review",
      contact: "ops@example.test",
      dateOfContact: "2026-01-08",
    });
  });

  it("keeps company deactivation as a Super Admin-only soft-delete operation", async () => {
    signInAs("clerk-admin-a");
    const companyAdminResponse = await request(app).patch("/api/companies/1").send({ isActive: false });
    expect(companyAdminResponse.status).toBe(403);
    expect(companyAdminResponse.body.error).toContain("Only Super Admins");

    signInAs("clerk-super");
    const superAdminResponse = await request(app).patch("/api/companies/1").send({ isActive: false });
    expect(superAdminResponse.status).toBe(200);
    expect(superAdminResponse.body.isActive).toBe(false);
  });

  it("allows Company Admins to update only their own company info and records audit events", async () => {
    signInAs("clerk-admin-a");

    const updateResponse = await request(app)
      .patch("/api/companies/1")
      .send({
        currentStatusDescription: "Company Admin updated current status.",
        currentChallenges: ["Cash flow pressure", "High absenteeism"],
        stakeholderEngagement: [
          {
            stakeholder: "Finance lead",
            engagementTopic: "Cash position",
            contact: "finance@example.test",
            dateOfContact: "2026-01-09",
          },
        ],
      });
    expect(updateResponse.status).toBe(200);
    expect(updateResponse.body.currentStatusDescription).toBe("Company Admin updated current status.");
    expect(updateResponse.body.currentChallenges).toEqual(["Cash flow pressure", "High absenteeism"]);
    expect(updateResponse.body.stakeholderEngagement[0].stakeholder).toBe("Finance lead");

    expect(
      (await request(app).patch("/api/companies/2").send({ currentChallenges: ["Long lead times"] })).status,
    ).toBe(403);

    signInAs("clerk-super");
    const auditResponse = await request(app).get("/api/audit-logs").query({ companyId: 1 });
    expect(auditResponse.status).toBe(200);
    expect(auditResponse.body.map((entry: any) => entry.eventType)).toEqual(
      expect.arrayContaining([
        "company.updated",
        "company_info.status_description_updated",
        "company_info.challenges_updated",
        "company_info.stakeholder_engagement_updated",
      ]),
    );
    expect(JSON.stringify(auditResponse.body)).not.toContain("Company Admin updated current status.");
  });

  it("allows Company Users to view their own company info but not update it", async () => {
    signInAs("clerk-user-a");

    const readResponse = await request(app).get("/api/companies/1");
    expect(readResponse.status).toBe(200);
    expect(readResponse.body.currentStatusDescription).toContain("Scaling output");
    expect(readResponse.body.currentChallenges).toContain("Cash flow pressure");
    expect(readResponse.body.stakeholderEngagement[0].stakeholder).toBe("QA board sponsor");

    const updateResponse = await request(app)
      .patch("/api/companies/1")
      .send({ currentStatusDescription: "Company User should not be able to write" });
    expect(updateResponse.status).toBe(403);
  });
});

describe("assigned work scope", () => {
  beforeEach(() => {
    mock.reset();
    const rows = mock.state.rows;
    for (const companyId of [1, 2]) {
      rows.users.push({ ...rows.users[2], id: 10 + companyId, companyId,
        clerkUserId: "peer-" + companyId, email: "peer" + companyId + "@example.test", firstName: "Peer" });
      rows.actions.push({ ...rows.actions[companyId - 1], id: 10 + companyId, assignedUserId: 10 + companyId, status: "completed" });
    }
    // A global scorer, a local participant without scores and a stale foreign assignment.
    for (const userId of [1, 2, 5]) {
      rows.assessmentAssignees.push({ ...rows.assessmentAssignees[1], userId, id: 20 + userId });
    }
    for (const userId of [1, 5, 11]) {
      rows.scores.push(...rows.scores.slice(0, 3).map(s => ({
        ...s, id: 100 * userId + s.id, userId, score: userId === 1 ? 1 : 0, notes: "Hidden score",
      })));
    }
    rows.criterionNotes.push({ ...rows.criterionNotes[0], id: 3, authorUserId: 5, note: "Foreign author" });
    signInAs("clerk-user-a");
  });

  const read = async (path: string) => (await request(app).get("/api/" + path).expect(200)).body;

  it("preserves the global contribution without admitting foreign scores after a refused transfer", async () => {
    const { users } = mock.state.rows;
    users.push({ ...users[0], id: 20, clerkUserId: "second-super", email: "second-super@example.test" });
    signInAs("second-super");
    const before = await read("assessments/103/results");
    expect(before.aggregateScores.map((s: Row) => s.score)).toEqual([2, 2.5]);
    const response = await request(app).patch("/api/users/1").send({ role: "company_admin", companyId: 2 }).expect(409);
    expect(response.body.error).toMatch(/retain.*history.*separate membership/i);
    expect(await read("assessments/103/results")).toEqual(before);
    expect(await read("scores?assessmentId=103&userId=5")).toEqual([]);
  });

  it.each([1, 2])("keeps lists, progress, summaries and totals consistent for company %i", async companyId => {
    signInAs(companyId === 1 ? "clerk-user-a" : "clerk-user-b");
    const ids = companyId === 1 ? [102, 103] : [201, 202];
    expect((await read("assessments")).map((c: Row) => c.id)).toEqual(ids);
    expect((await read("scores/progress?companyId=" + companyId)).cycles.map((c: Row) => c.assessmentId)).toEqual([ids[1]]);
    expect((await read("actions")).map((a: Row) => a.id)).toEqual([companyId]);
    expect(await read("actions/summary?companyId=" + companyId)).toMatchObject({ total: 1, completed: 0 });
    expect(await read("companies/" + companyId + "/dashboard")).toMatchObject({
      totalUsers: 1, totalAssessments: 2, completedAssessments: 1, activeActions: 1, completedActions: 0,
    });
    signInAs("peer-" + companyId);
    expect(await read("assessments")).toEqual([]);
    expect((await read("scores/progress?companyId=" + companyId)).cycles).toEqual([]);
    expect(await read("companies/" + companyId + "/dashboard")).toMatchObject({
      totalAssessments: 0, completedAssessments: 0, latestAssessmentId: null, latestCompletedAt: null,
      latestCycleScore: null, activeActions: 0, completedActions: 1,
    });
    expect(await read("actions/" + (10 + companyId))).toMatchObject({ assessmentId: null });
    expect(await read("actions?assessmentId=" + ids[1])).toEqual([]);
  });

  it("denies unassigned detail, score and radar reads including a substituted primary cycle", async () => {
    for (const path of ["assessments/101", "scores?assessmentId=101", "scores/radar?assessmentId=101&compareAssessmentIds=103",
      "actions/11", "users/2"]) {
      await request(app).get("/api/" + path).expect(404);
    }
    await request(app).get("/api/companies/1/users").expect(403);
    expect(await read("users/3")).toMatchObject({ id: 3 });
    expect((await read("scores/radar?assessmentId=103&compareAssessmentIds=101,102,202")).series.map((s: Row) => s.label))
      .toEqual(["A Complete", "A Active (provisional)"]);
  });

  it("scopes the candidates before ranking or flagging an undated completion", async () => {
    const hidden = mock.state.rows.assessmentCycles.find(c => c.id === 101)!;
    hidden.status = "completed";
    for (const date of [new Date("2026-05-01"), null]) {
      hidden.completedAt = date;
      expect(await read("companies/1/dashboard")).toMatchObject({
        totalAssessments: 2, completedAssessments: 1, latestAssessmentId: 103,
        latestCycleScore: 2.25, completionDateNeedsReview: false,
      });
      expect(await read("scores/progress?companyId=1")).toMatchObject({
        completionDateNeedsReview: false, cycles: [{ assessmentId: 103, overallScore: 2.25 }],
      });
    }
    signInAs("clerk-admin-a");
    expect(await read("companies/1/dashboard")).toMatchObject({
      completedAssessments: 2, latestAssessmentId: null, completionDateNeedsReview: true,
    });
  });

  it("rounds completed results once across all six snapshot answers without revealing the global scorer", async () => {
    const { assessmentQuestions, scores } = mock.state.rows;
    // Only this snapshot places the third criterion in Strategy, not the live catalogue.
    const first = assessmentQuestions.find(q => q.id === 1031)!;
    Object.assign(assessmentQuestions.find(q => q.id === 1033)!, {
      domainId: first.domainId, domainName: first.domainName, domainOrder: first.domainOrder,
      categoryId: first.categoryId, categoryName: first.categoryName, categoryOrder: first.categoryOrder,
    });
    for (const [userId, values] of [[3, [0, 0, 2]], [1, [0, 0, 3]]] as const) {
      values.forEach((value, i) => {
        scores.find(s => s.userId === userId && s.assessmentQuestionId === 1031 + i)!.score = value;
      });
    }

    const results = await read("assessments/103/results");
    expect(results.aggregateScores.map((d: Row) => d.score)).toEqual([0.83, null]);
    expect(results.userScores.map((u: Row) => u.userId)).toEqual([3]);
    expect(results.userScores[0].domainScores[0].score).toBe(0.67);
    expect((await read("scores/radar?assessmentId=103")).series[0].scores).toEqual([0.83, null]);
    signInAs("clerk-admin-a");
    expect((await read("reports/company/1")).latestResults.aggregateScores).toEqual(results.aggregateScores);
  });

  it("keeps equal respondent weighting for partial active results", async () => {
    const { assessmentAssignees, scores } = mock.state.rows;
    assessmentAssignees.push({ ...assessmentAssignees[0], id: 50, userId: 1 });
    for (const [userId, assessmentQuestionId, score] of [[3, 1021, 0], [3, 1022, 0], [1, 1021, 4]]) {
      scores.push({ ...scores[0], id: 10000 + scores.length, assessmentId: 102, userId, assessmentQuestionId, score });
    }
    const results = await read("assessments/102/results");
    expect(results.aggregateScores.map((d: Row) => d.score)).toEqual([2, null]);
    expect(results.userScores.map((u: Row) => u.userId)).toEqual([3]);
  });

  it("uses only authorised contributors across reports, exports and programme benchmarks", async () => {
    const { criterionNotes } = mock.state.rows;
    criterionNotes.push({ ...criterionNotes[0], id: 4, authorUserId: 1, note: "Global evidence" });
    signInAs("clerk-admin-a");
    const report = await read("reports/company/1");
    expect(report.progressData.cycles).toMatchObject([{ assessmentId: 103, overallScore: 2.25 }]);
    expect(report.latestResults.criterionNotes.map((n: Row) => n.authorUserId)).toEqual([2]);
    expect(report.assessmentCycles.find((c: Row) => c.id === 103).completedUserIds.sort()).toEqual([2, 3]);
    const csv = await request(app).get("/api/reports/company/1/export?template=operational_detail").expect(200);
    expect(csv.text).toContain("1,Strategy,2,Weak,2.25");
    expect(csv.text).not.toMatch(/Global evidence|Foreign author|Hidden score|Super Admin/);
    signInAs("clerk-super");
    expect((await read("reports/cross-company-radar?companyIds=1")).series[0].scores).toEqual([2, 2.5]);
    expect((await read("reports/superadmin")).companySummaries.find((c: Row) => c.companyId === 1).latestOverallScore).toBe(2.25);
    expect((await read("reports/programme")).heatmap.find((c: Row) => c.companyId === 1).overallScore).toBe(2.25);
    expect((await read("reports/company/1")).criterionNotes.map((n: Row) => n.authorUserId).sort()).toEqual([1, 2]);
  });

  it.each([
    ["clerk-user-a", [3], ["User A"]],
    ["clerk-admin-a", [2, 3], ["Admin A", "User A"]],
    ["clerk-super", [1, 2, 3], ["Super Admin", "Admin A", "User A"]],
  ] as const)("scopes names and answers separately from aggregate contributions for %s", async (actor, visible, labels) => {
    signInAs(actor);
    const cycle = await read("assessments/103");
    expect(cycle.assignedUserIds.sort()).toEqual(visible);
    expect(cycle.completedUserIds.sort()).toEqual(visible);
    const results = await read("assessments/103/results");
    expect(results.userScores.map((s: Row) => s.userId).sort()).toEqual(visible);
    expect(results.aggregateScores.map((s: Row) => s.score)).toEqual([2, 2.5]);
    expect(results.criterionNotes.map((n: Row) => n.authorUserId)).toEqual([2]);
    expect(await read("assessment-criterion-notes?assessmentId=103")).toEqual(results.criterionNotes);
    const scores = await read("scores?assessmentId=103");
    expect([...new Set(scores.map((s: Row) => s.userId))].sort()).toEqual(actor === "clerk-super" ? [1, 3] : [3]);
    expect(await read("scores?assessmentId=103&userId=5")).toEqual([]);
    const overlay = await read("scores/radar?assessmentId=103&userIds=1,2,3,4,5,11,12");
    expect(overlay.series.map((s: Row) => s.label).sort()).toEqual([...labels].sort());
    expect((await read("scores/radar?assessmentId=103")).series[0].scores).toEqual([2, 2.5]);
    expect((await read("scores/progress?companyId=1")).cycles.at(-1).overallScore).toBe(2.25);
    expect((await read("companies/1/dashboard")).latestCycleScore).toBe(2.25);
  });

  it("allows only status changes on assigned actions and rechecks membership on the next request", async () => {
    const patch = (id: number, data: Row) => request(app).patch("/api/actions/" + id).send(data);
    for (const field of ["assignedUserId", "priority", "title", "description", "dueDate", "completedDate", "companyId", "extra"]) {
      await patch(1, { status: "completed", [field]: null }).expect(403);
    }
    await patch(1, { status: "invalid" }).expect(400);
    await patch(11, { status: "completed" }).expect(404);
    expect(mock.state.rows.actions[0].status).toBe("not_started");
    expect(mock.state.rows.auditLogs).toHaveLength(0);
    expect((await patch(1, { status: "completed" }).expect(200)).body.completedDate).toBeTruthy();
    expect((await patch(1, { status: "in_progress" }).expect(200)).body.completedDate).toBeNull();
    mock.state.rows.users[2].companyId = 2;
    expect(await read("assessments")).toEqual([]);
    expect(await read("actions")).toEqual([]);
    await request(app).get("/api/assessments/103").expect(403);
  });

  it("does not re-expose hidden identities through a company report or an action after reassignment", async () => {
    await request(app).get("/api/reports/company/1").expect(403);
    signInAs("clerk-admin-a");
    mock.state.rows.actions.push({ ...mock.state.rows.actions[0], id: 20, assignedUserId: 5, assessmentId: 202 });
    const report = await read("reports/company/1");
    expect(report.assessmentCycles.find((c: Row) => c.id === 103).assignedUserIds.sort()).toEqual([2, 3]);
    expect(report.criterionNotes.map((n: Row) => n.authorUserId)).toEqual([2]);
    expect(report.latestResults.aggregateScores.map((s: Row) => s.score)).toEqual([2, 2.5]);
    expect(report.actions.find((a: Row) => a.id === 20)).toMatchObject({ assignedUserId: null, assessmentId: null });
    expect(await read("actions/20")).toMatchObject({ assignedUserId: null, assessmentId: null });
    expect(await read("actions?assignedUserId=5")).toEqual([]);
    expect(await read("actions?assessmentId=202")).toEqual([]);
  });

  it("preserves completion locks without naming a hidden scorer in missing sections", async () => {
    signInAs("clerk-admin-a");
    mock.state.rows.assessmentAssignees.push({ ...mock.state.rows.assessmentAssignees[0], userId: 1, id: 40 });
    const response = await request(app).patch("/api/assessments/102").send({ status: "completed" }).expect(400);
    expect(response.body.missingSections.some((s: Row) => s.userId === null)).toBe(true);
    expect(response.body.missingSections.every((s: Row) => s.userId === 3 || s.userId === null)).toBe(true);
    expect(response.text).not.toContain("Super Admin");
  });
});

describe("assessment lifecycle", () => {
  beforeEach(() => {
    mock.reset();
  });

  it("lets a company admin complete a global-only assessment only after all snapshot questions are scored", async () => {
    const path = "/api/assessments/102";
    const detail = async () => (await request(app).get(path).expect(200)).body;
    signInAs("clerk-admin-a");
    await request(app).post(path + "/assign").send({ userIds: [] }).expect(200);
    const empty = await detail();
    expect(empty.hasHiddenRespondents).toBe(false);
    expect(empty).not.toHaveProperty("hiddenRespondentsReady");

    signInAs("clerk-super");
    await request(app).post("/api/scores").send({ assessmentId: 102, scores: [{ criterionId: 1, score: 0 }] }).expect(200);
    // A legacy completion marker is not proof that every required answer exists.
    mock.state.rows.assessmentAssignees.find(a => a.assessmentId === 102)!.completedAt = new Date();
    signInAs("clerk-admin-a");
    expect(await detail()).toEqual({ ...empty, hasHiddenRespondents: true, hiddenRespondentsReady: false });
    await request(app).patch(path).send({ status: "completed" }).expect(400);

    signInAs("clerk-super");
    await request(app).post("/api/scores").send({
      assessmentId: 102, scores: [{ criterionId: 2, score: 0 }, { criterionId: 3, score: 0 }],
    }).expect(200);
    signInAs("clerk-admin-a");
    expect(await detail()).toEqual({ ...empty, hasHiddenRespondents: true, hiddenRespondentsReady: true });
    await request(app).patch(path).send({ status: "completed" }).expect(200);
    expect(await detail()).toMatchObject({ status: "completed", assignedUserIds: [], completedUserIds: [] });
  });

  it("restricts anonymous readiness to active company-admin detail, including mixed assignments", async () => {
    const path = "/api/assessments/102";
    const noFlags = (cycle: Row) => {
      expect(cycle).not.toHaveProperty("hasHiddenRespondents");
      expect(cycle).not.toHaveProperty("hiddenRespondentsReady");
    };
    signInAs("clerk-super");
    await request(app).post("/api/scores").send({ assessmentId: 102, scores: [{ criterionId: 1, score: 2 }] }).expect(200);
    noFlags((await request(app).get(path).expect(200)).body);
    signInAs("clerk-user-a");
    noFlags((await request(app).get(path).expect(200)).body);
    signInAs("clerk-admin-a");
    expect((await request(app).get(path).expect(200)).body).toMatchObject({
      assignedUserIds: [3], completedUserIds: [], hasHiddenRespondents: true, hiddenRespondentsReady: false,
    });
    (await request(app).get("/api/assessments").expect(200)).body.forEach(noFlags);
    noFlags((await request(app).get("/api/assessments/101").expect(200)).body);
    noFlags((await request(app).get("/api/assessments/103").expect(200)).body);
  });

  it("covers draft creation, activation, scoring, completion tracking, and final completion", async () => {
    signInAs("clerk-admin-a");
    const createResponse = await request(app)
      .post("/api/assessments")
      .send({ companyId: 1, name: "Lifecycle Assessment", description: "Safety test" });
    expect(createResponse.status).toBe(201);
    expect(createResponse.body.status).toBe("draft");
    expect(createResponse.body.completedAt).toBeNull();
    const assessmentId = createResponse.body.id;

    await request(app).post(`/api/assessments/${assessmentId}/assign`).send({ userIds: [3] }).expect(200);

    signInAs("clerk-user-a");
    const draftScoreResponse = await request(app)
      .post("/api/scores")
      .send({ assessmentId, scores: [{ criterionId: 1, score: 2 }] });
    expect(draftScoreResponse.status).toBe(400);
    expect(draftScoreResponse.body.error).toContain("not active");

    signInAs("clerk-admin-a");
    const activateResponse = await request(app).patch(`/api/assessments/${assessmentId}`).send({ status: "active" });
    expect(activateResponse.status).toBe(200);
    expect(activateResponse.body.status).toBe("active");

    signInAs("clerk-user-a");
    const invalidScoreResponse = await request(app)
      .post("/api/scores")
      .send({ assessmentId, scores: [{ criterionId: 1, score: 5, notes: "Invalid" }] });
    expect(invalidScoreResponse.status).toBe(400);

    const partialScoreResponse = await request(app)
      .post("/api/scores")
      .send({ assessmentId, scores: [{ criterionId: 1, score: 2, notes: "Partial" }] });
    expect(partialScoreResponse.status).toBe(200);

    const afterPartial = await request(app).get(`/api/assessments/${assessmentId}`);
    expect(afterPartial.body.completedUserIds).toEqual([]);

    signInAs("clerk-admin-a");
    const incompleteCompleteResponse = await request(app).patch(`/api/assessments/${assessmentId}`).send({ status: "completed" });
    expect(incompleteCompleteResponse.status).toBe(400);
    expect(incompleteCompleteResponse.body.error).toContain("required scores");
    expect(incompleteCompleteResponse.body.missingSections.map((section: any) => `${section.domainName}/${section.categoryName}`)).toEqual([
      "Strategy/Planning",
      "Operations/Execution",
    ]);

    signInAs("clerk-user-a");
    const fullScoreResponse = await request(app).post("/api/scores").send({
      assessmentId,
      scores: [
        { criterionId: 1, score: 3, notes: "Updated" },
        { criterionId: 2, score: 3, notes: "Complete" },
        { criterionId: 3, score: 4, notes: "Complete" },
      ],
    });
    expect(fullScoreResponse.status).toBe(200);
    expect(fullScoreResponse.body).toHaveLength(3);

    const afterCompleteScores = await request(app).get(`/api/assessments/${assessmentId}`);
    expect(afterCompleteScores.body.completedUserIds).toEqual([3]);
    expect(afterCompleteScores.body.completedAt).toBeNull();

    signInAs("clerk-admin-a");
    const completeResponse = await request(app).patch(`/api/assessments/${assessmentId}`).send({ status: "completed" });
    expect(completeResponse.status).toBe(200);
    expect(completeResponse.body.status).toBe("completed");
    expect(Date.parse(completeResponse.body.completedAt)).toBeGreaterThan(0);
    const renamed = await request(app).patch(`/api/assessments/${assessmentId}`).send({ name: "Retitled" }).expect(200);
    expect(renamed.body.completedAt).toBe(completeResponse.body.completedAt);

    signInAs("clerk-user-a");
    expect(
      (await request(app).post("/api/scores").send({ assessmentId, scores: [{ criterionId: 1, score: 4 }] })).status,
    ).toBe(400);
  });

  it.each([
    { actor: "clerk-super", userIds: [1, 2, 3] },
    { actor: "clerk-admin-a", userIds: [2, 3] },
  ])("keeps the global scorer when $actor adds a participant", async ({ actor, userIds }) => {
    signInAs("clerk-super");
    await request(app).post("/api/scores").send({ assessmentId: 102, scores: [{ criterionId: 1, score: 0 }] }).expect(200);
    signInAs(actor);
    const saved = await request(app).post("/api/assessments/102/assign").send({ userIds }).expect(200);
    expect(saved.body.assignedUserIds.sort()).toEqual(userIds);
    const blocked = await request(app).patch("/api/assessments/102").send({ status: "completed" }).expect(400);
    const visibleId = actor === "clerk-super" ? 1 : null;
    const missing = blocked.body.missingSections.filter((section: Row) => section.userId === visibleId);
    if (actor === "clerk-admin-a") {
      expect(missing.map((section: Row) => section.userName)).toEqual(["Other participant", "Other participant"]);
      expect(blocked.body.missingSections.map((section: Row) => section.userId)).not.toContain(1);
    }
    signInAs("clerk-super");
    const retained = await request(app).get("/api/assessments/102").expect(200);
    expect(retained.body.assignedUserIds.sort()).toEqual([1, 2, 3]);
    expect(missing.flatMap((section: Row) => section.missingCriteria)).toEqual(["Strategy criterion 2", "Operations criterion 1"]);
  });

  it("does not create a locked global participant for an empty score save", async () => {
    signInAs("clerk-super");
    await request(app).post("/api/scores").send({ assessmentId: 102, scores: [] }).expect(200, []);
    expect((await request(app).get("/api/assessments/102")).body.assignedUserIds).toEqual([3]);
  });

  it("retains inactive respondents, rejects their removal and blocks incomplete work", async () => {
    signInAs("clerk-user-a");
    await request(app).post("/api/scores").send({ assessmentId: 102, scores: [{ criterionId: 1, score: 0 }] }).expect(200);
    mock.state.rows.users.find(u => u.id === 3)!.isActive = false;
    signInAs("clerk-admin-a");
    const assign = (userIds: number[]) => request(app).post("/api/assessments/102/assign").send({ userIds });
    await assign([2, 3]).expect(200);
    await assign([2]).expect(409);
    await assign([3]).expect(200);
    const blocked = await request(app).patch("/api/assessments/102").send({ status: "completed" }).expect(400);
    expect(blocked.body.missingSections.map((s: Row) => s.userId)).toEqual([3, 3]);
  });

  it("rejects new global, inactive and unknown participants even with a matching company", async () => {
    mock.state.rows.users.find(u => u.id === 1)!.companyId = 1;
    mock.state.rows.users.find(u => u.id === 3)!.isActive = false;
    signInAs("clerk-admin-a");
    for (const id of [1, 3, 999]) {
      await request(app).post("/api/assessments/101/assign").send({ userIds: [2, id] }).expect(400);
    }
    expect((await request(app).get("/api/assessments/101")).body.assignedUserIds).toEqual([]);
  });

  it("allows Super Admins to score and complete a selected company assessment without prior assignment", async () => {
    signInAs("clerk-super");
    const createResponse = await request(app)
      .post("/api/assessments")
      .send({ companyId: 2, name: "Super Admin Controlled Assessment", description: "Setup on behalf of Beta" });
    expect(createResponse.status).toBe(201);
    const assessmentId = createResponse.body.id;

    await request(app).patch(`/api/assessments/${assessmentId}`).send({ status: "active" }).expect(200);

    const scoreResponse = await request(app).post("/api/scores").send({
      assessmentId,
      scores: [
        { criterionId: 1, score: 3, notes: "Super Admin score" },
        { criterionId: 2, score: 3, notes: "Super Admin score" },
        { criterionId: 3, score: 4, notes: "Super Admin score" },
      ],
    });
    expect(scoreResponse.status).toBe(200);
    expect(scoreResponse.body).toHaveLength(3);

    const afterScores = await request(app).get(`/api/assessments/${assessmentId}`);
    expect(afterScores.body.assignedUserIds).toEqual([1]);
    expect(afterScores.body.completedUserIds).toEqual([1]);

    const completeResponse = await request(app).patch(`/api/assessments/${assessmentId}`).send({ status: "completed" });
    expect(completeResponse.status).toBe(200);
    expect(completeResponse.body.status).toBe("completed");

    const radarResponse = await request(app).get("/api/scores/radar").query({ assessmentId });
    expect(radarResponse.status).toBe(200);
    expect(radarResponse.body.series[0].scores).toEqual([3, 4]);

    signInAs("clerk-user-a");
    expect(
      (await request(app).post("/api/scores").send({ assessmentId, scores: [{ criterionId: 1, score: 2 }] })).status,
    ).toBe(403);
  });
});

describe("criterion evidence notes", () => {
  beforeEach(() => {
    mock.reset();
  });

  it("allows same-company admins and assigned users to create and list criterion notes", async () => {
    signInAs("clerk-admin-a");
    const adminCreateResponse = await request(app)
      .post("/api/assessment-criterion-notes")
      .send({ assessmentId: 103, criterionId: 1, note: "  Board pack evidence attached offline  " });
    expect(adminCreateResponse.status).toBe(201);
    expect(adminCreateResponse.body).toMatchObject({
      companyId: 1,
      assessmentId: 103,
      criterionId: 1,
      authorUserId: 2,
      authorName: "Admin A",
      note: "Board pack evidence attached offline",
    });

    const adminListResponse = await request(app)
      .get("/api/assessment-criterion-notes")
      .query({ assessmentId: 103, criterionId: 1 });
    expect(adminListResponse.status).toBe(200);
    expect(adminListResponse.body.map((note: any) => note.note)).toEqual([
      "Customer evidence reviewed",
      "Board pack evidence attached offline",
    ]);

    signInAs("clerk-user-a");
    const userCreateResponse = await request(app)
      .post("/api/assessment-criterion-notes")
      .send({ assessmentId: 102, criterionId: 2, note: "Operator interview evidence" });
    expect(userCreateResponse.status).toBe(201);
    expect(userCreateResponse.body).toMatchObject({
      companyId: 1,
      assessmentId: 102,
      criterionId: 2,
      authorUserId: 3,
      authorName: "User A",
    });

    const userListResponse = await request(app)
      .get("/api/assessment-criterion-notes")
      .query({ assessmentId: 102 });
    expect(userListResponse.status).toBe(200);
    expect(userListResponse.body.map((note: any) => note.note)).toEqual(["Operator interview evidence"]);
  });

  it("blocks cross-company and unassigned criterion note access", async () => {
    signInAs("clerk-admin-a");
    expect((await request(app).get("/api/assessment-criterion-notes").query({ assessmentId: 202 })).status).toBe(403);
    expect(
      (await request(app)
        .post("/api/assessment-criterion-notes")
        .send({ assessmentId: 202, criterionId: 1, note: "Cross-company note" })).status,
    ).toBe(403);

    signInAs("clerk-user-a");
    expect(
      (await request(app)
        .post("/api/assessment-criterion-notes")
        .send({ assessmentId: 101, criterionId: 1, note: "Unassigned note" })).status,
    ).toBe(403);

    signInAs("clerk-user-b");
    expect((await request(app).get("/api/assessment-criterion-notes").query({ assessmentId: 103 })).status).toBe(403);

    signInAs("clerk-super");
    const superAdminResponse = await request(app).get("/api/assessment-criterion-notes").query({ assessmentId: 202 });
    expect(superAdminResponse.status).toBe(200);
    expect(superAdminResponse.body.map((note: any) => note.companyId)).toEqual([2]);
  });

  it("surfaces criterion notes in assessment results and report composition", async () => {
    signInAs("clerk-admin-a");

    const resultsResponse = await request(app).get("/api/assessments/103/results");
    expect(resultsResponse.status).toBe(200);
    expect(resultsResponse.body.criterionNotes).toHaveLength(1);
    expect(resultsResponse.body.criterionNotes[0]).toMatchObject({
      companyId: 1,
      assessmentId: 103,
      criterionId: 1,
      authorName: "Admin A",
      note: "Customer evidence reviewed",
    });

    const reportResponse = await request(app).get("/api/reports/company/1");
    expect(reportResponse.status).toBe(200);
    expect(reportResponse.body.criterionNotes).toHaveLength(1);

    const composition = composeCompanyReport(reportResponse.body, "operational_detail", "company_admin", companyActionTotals(reportResponse.body.actions));
    expect(composition.coverSummary.evidenceNotes).toBe(1);
    expect(composition.executiveSummary.bullets).toContain("1 criterion evidence note is available for review context.");
  });
});

describe("dashboard, report, and analytics smoke coverage", () => {
  beforeEach(() => {
    mock.reset();
  });

  const completion = "2026-03-01T00:00:00.000Z";

  function seedReportingCycles() {
    const { assessmentCycles, assessmentQuestions, scores, criterionNotes, actions, assessmentAssignees } = mock.state.rows;
    Object.assign(assessmentCycles.find(c => c.id === 103)!, { completedAt: new Date(completion) });
    Object.assign(assessmentCycles.find(c => c.id === 101)!, {
      status: "completed", name: "Renamed history", createdAt: new Date("2026-02-01"),
      completedAt: new Date("2026-02-15"), updatedAt: new Date("2026-05-01"),
    });
    assessmentQuestions.find(q => q.id === 1011)!.name = "Historical wording";
    assessmentAssignees.push({ assessmentId: 101, userId: 3, completedAt: new Date("2026-02-15") });
    assessmentAssignees.push({ assessmentId: 103, userId: 1, completedAt: new Date(completion) });
    scores.splice(0, 3);
    for (const [assessmentId, userId, values] of [
      [103, 3, [0, 2, 2]], [103, 1, [2, 4, 2]], [101, 3, [0, 0, 0]], [102, 3, [4, 4, 4]],
    ] as const) {
      values.forEach((score, i) => scores.push({ assessmentId, userId, assessmentQuestionId: assessmentId * 10 + i + 1, score }));
    }
    for (const assessmentId of [101, 102]) {
      criterionNotes.push({ ...criterionNotes[0], assessmentId, assessmentQuestionId: assessmentId * 10 + 1, note: "Other cycle evidence" });
      actions.push({ ...actions[0], assessmentId, title: "Other cycle action" });
    }
  }

  it("selects the same completed snapshot, scores and evidence on every latest surface", async () => {
    seedReportingCycles();
    const latest = { latestAssessmentId: 103, latestCompletedAt: completion, completionDateNeedsReview: false };
    const get = async (path: string) => (await request(app).get("/api/" + path).expect(200)).body;
    const dashboard = await get("companies/1/dashboard");
    expect(dashboard).toMatchObject({ ...latest, latestCycleScore: 2 });
    expect(dashboard.domainSummaries.map((d: Row) => d.averageScore)).toEqual([2, 2]);
    const report = await get("reports/company/1");
    expect(report.latestResults).toMatchObject({ assessmentId: 103, aggregateScores: [{ score: 2 }, { score: 2 }] });
    expect(report.criterionNotes.map((n: Row) => n.assessmentId)).toEqual([103]);
    expect(report.actions.map((a: Row) => a.assessmentId)).toEqual([103]);
    expect(report.progressData.cycles).toMatchObject([
      { assessmentId: 101, overallScore: 0 }, { assessmentId: 103, completedAt: completion, overallScore: 2 },
    ]);
    expect(report.progressData.cycles[0].questionSetSignature).not.toBe(report.progressData.cycles[1].questionSetSignature);
    expect(await get("scores/progress?companyId=1")).toEqual(report.progressData);
    expect((await get("reports/superadmin")).companySummaries[0]).toMatchObject({ ...latest, latestOverallScore: 2 });
    expect((await get("reports/cross-company-radar?companyIds=1")).series[0]).toMatchObject({ ...latest, scores: [2, 2] });
    expect((await get("scores/radar?assessmentId=103")).series[0].scores).toEqual([2, 2]);
    expect((await get("scores/radar?assessmentId=102")).series[0].label).toMatch(/provisional/i);
    const programme = await get("reports/programme");
    expect(programme.heatmap.find((r: Row) => r.companyId === 1)).toMatchObject({ ...latest, overallScore: 2 });
    expect(programme.domainBenchmarks[0].averageScore).toBe(1.75);
  });

  it("breaks completion ties by ID, even when the lower ID was edited later", async () => {
    seedReportingCycles();
    mock.state.rows.assessmentCycles.find(c => c.id === 101)!.completedAt = new Date(completion);
    const { body } = await request(app).get("/api/reports/company/1").expect(200);
    expect(body.latestResults.assessmentId).toBe(103);
    expect(body.progressData.cycles.map((c: Row) => c.assessmentId)).toEqual([101, 103]);
  });

  it("uses only a unique scoped completion audit, without backfilling or guessing a winner", async () => {
    seedReportingCycles();
    const cycle = mock.state.rows.assessmentCycles.find(c => c.id === 103)!;
    cycle.completedAt = null;
    const audit = { eventType: "assessment.status_changed", targetType: "assessment", targetId: "103",
      companyId: 1, createdAt: new Date(completion), metadata: { previousStatus: "active", nextStatus: "completed" } };
    mock.state.rows.auditLogs.push(audit, { ...audit, companyId: 2 });
    const report = async () => (await request(app).get("/api/reports/company/1").expect(200)).body;
    expect((await report()).progressData.cycles.at(-1)).toMatchObject({ assessmentId: 103, completedAt: completion });
    expect(cycle.completedAt).toBeNull();
    mock.state.rows.auditLogs.push({ ...audit });
    const ambiguous = await report();
    expect(ambiguous.completionDateNeedsReview).toBe(true);
    expect(ambiguous.latestResults).toBeUndefined();
    expect(ambiguous.criterionNotes).toEqual([]);
    expect(ambiguous.progressData.cycles.map((c: Row) => c.assessmentId)).toEqual([101]);
    const csv = await request(app).get("/api/reports/company/1/export").expect(200);
    expect(csv.text).toContain("Completion date needs review");
    expect(csv.text).not.toMatch(/domain_findings|evidence_note/);
    const programme = (await request(app).get("/api/reports/programme").expect(200)).body;
    expect(programme.heatmap.find((r: Row) => r.companyId === 1)).toMatchObject({ completionDateNeedsReview: true, overallScore: null });
    expect(programme.domainBenchmarks[0].companiesScored).toBe(1);
  });

  it("returns empty results, not a provisional score or a validation error, without completions", async () => {
    mock.state.rows.assessmentCycles.find(c => c.id === 103)!.status = "active";
    const { body } = await request(app).get("/api/reports/company/1").expect(200);
    expect(body).toMatchObject({ progressData: { cycles: [] }, criterionNotes: [], completionDateNeedsReview: false });
    expect(body.latestResults).toBeUndefined();
  });

  it.each(["board_ready", "executive_summary", "operational_detail"])("renders the selected result in every %s export", async template => {
    seedReportingCycles();
    signInAs("clerk-admin-a");
    // Only a previous cycle has outstanding work. Another tenant also has an open action.
    for (const action of mock.state.rows.actions.filter(a => a.companyId === 1)) {
      action.status = action.assessmentId === 101 ? "on_hold" : "completed";
    }
    const report = (await request(app).get("/api/reports/company/1").expect(200)).body;
    expect(report.actions).toMatchObject([{ assessmentId: 103, status: "completed" }]);
    for (const format of ["csv", "pdf", "xlsx"]) {
      const response = await request(app).get("/api/reports/company/1/export").query({ template, format })
        .buffer(true).parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on("data", chunk => chunks.push(Buffer.from(chunk)));
          res.on("end", () => callback(null, Buffer.concat(chunks)));
        }).expect(200);
      const output = response.body.toString("utf8");
      expect(output).toContain("A Complete");
      expect(output).toContain(completion);
      expect(output).toContain("0-4");
      expect(output).not.toMatch(/Other cycle|Renamed history|Historical wording|Super Admin benchmarking context/);
      if (format === "csv") expect(output).toContain("action_summary,1,Acme Precision,,Open actions,");
      expect(output).toContain("1 open action");
      if (format === "pdf" && template !== "executive_summary") {
        expect(output).toContain("3 total actions");
        expect(output).toContain("on hold: 1");
        expect(output).toContain("All open actions are linked to other assessments.");
      }
      if (format === "xlsx") expect(output).toMatch(/Open actions<\/t>.*?<v>1<\/v>/);
      if (format === "csv") expect(output).toContain("103,A Complete," + completion + ",1,Strategy,2,Weak,2");
      if (format === "pdf") expect(output).toContain("2.00 / 4");
      if (format === "xlsx") expect(output).toMatch(/Strategy<\/t>.*?<v>2<\/v>/);
      if (template !== "executive_summary" || format !== "pdf") expect(output).toContain("Customer evidence reviewed");
      if (template === "operational_detail") expect(output).toContain("Strategy criterion 1");
    }
  });

  it("smoke-tests company-scoped dashboard and report endpoints", async () => {
    signInAs("clerk-admin-a");

    const dashboardResponse = await request(app).get("/api/companies/1/dashboard");
    expect(dashboardResponse.status).toBe(200);
    expect(dashboardResponse.body.companyId).toBe(1);
    expect(dashboardResponse.body.totalAssessments).toBe(3);

    expect((await request(app).get("/api/companies/2/dashboard")).status).toBe(403);

    const companyReportResponse = await request(app).get("/api/reports/company/1");
    expect(companyReportResponse.status).toBe(200);
    expect(companyReportResponse.body.company.id).toBe(1);

    const exportResponse = await request(app).get("/api/reports/company/1/export").query({ format: "csv" });
    expect(exportResponse.status).toBe(200);
    expect(exportResponse.headers["content-type"]).toContain("text/csv");
    expect(exportResponse.headers["content-disposition"]).toContain("acme-precision-board-ready-report.csv");
    expect(exportResponse.text).toContain("template,section,company_id,company_name,item_id,item_name,item_date");
    expect(exportResponse.text).toContain("board_ready,company_info,1,Acme Precision,,Current Status Description");
    expect(exportResponse.text).toContain("Production under-utilisation");
    expect(exportResponse.text).toContain("Stakeholder: QA board sponsor");
    expect(exportResponse.text).toContain("Pilot readiness");
    expect(exportResponse.text).toContain("board_ready,domain_findings,1,Acme Precision");
    expect(exportResponse.text).toContain("1,Strategy,3,Developing,3.5");

    const workbookResponse = await request(app)
      .get("/api/reports/company/1/export")
      .query({ format: "xlsx", template: "operational_detail" })
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => callback(null, Buffer.concat(chunks)));
      });
    expect(workbookResponse.status).toBe(200);
    expect(workbookResponse.headers["content-type"]).toContain("spreadsheetml.sheet");
    expect(workbookResponse.headers["content-disposition"]).toContain("acme-precision-operational-detail-report.xlsx");
    expect(workbookResponse.body.subarray(0, 2).toString("utf8")).toBe("PK");
    const workbookText = workbookResponse.body.toString("utf8");
    expect(workbookText).toContain("Summary");
    expect(workbookText).toContain("Company Info");
    expect(workbookText).toContain("Production under-utilisation");
    expect(workbookText).toContain("Stakeholder");
    expect(workbookText).toContain("QA board sponsor");
    expect(workbookText).toContain("Domain Scores");
    expect(workbookText).toContain("Actions");
    expect(workbookText).toContain("Strategy");
    expect(workbookText).toContain("A action");

    expect((await request(app).get("/api/reports/company/2")).status).toBe(403);
    expect((await request(app).get("/api/reports/company/2/export").query({ format: "csv" })).status).toBe(403);

    signInAs("clerk-user-a");
    expect((await request(app).get("/api/reports/company/1/export").query({ format: "csv" })).status).toBe(403);
  });

  it("supports report template selection and rejects unsupported export options", async () => {
    signInAs("clerk-admin-a");

    const operationalResponse = await request(app)
      .get("/api/reports/company/1/export")
      .query({ format: "csv", template: "operational_detail" });
    expect(operationalResponse.status).toBe(200);
    expect(operationalResponse.headers["content-disposition"]).toContain("operational-detail-report.csv");
    expect(operationalResponse.text).toContain("operational_detail,action_roadmap");

    const executiveResponse = await request(app)
      .get("/api/reports/company/1/export")
      .query({ format: "csv", template: "executive_summary" });
    expect(executiveResponse.status).toBe(200);
    expect(executiveResponse.headers["content-disposition"]).toContain("executive-summary-only.csv");
    expect(executiveResponse.text).not.toContain("action_roadmap");

    expect((await request(app).get("/api/reports/company/1/export").query({ format: "xls" })).status).toBe(400);
    expect((await request(app).get("/api/reports/company/1/export").query({ template: "weekly" })).status).toBe(400);
  });

  it("smoke-tests Super Admin reporting and cross-company radar endpoints", async () => {
    signInAs("clerk-super");

    const superReportResponse = await request(app).get("/api/reports/superadmin");
    expect(superReportResponse.status).toBe(200);
    expect(superReportResponse.body.totalCompanies).toBe(2);
    expect(superReportResponse.body.companyInfo).toEqual([
      expect.objectContaining({
        companyId: 1,
        companyName: "Acme Precision",
        currentStatusDescription: "Scaling output with pressure on cash and delivery.",
        currentChallenges: ["Cash flow pressure", "Production under-utilisation"],
        stakeholderEngagement: expect.arrayContaining([
          expect.objectContaining({ stakeholder: "QA board sponsor" }),
        ]),
        challengeCount: 2,
      }),
      expect.objectContaining({
        companyId: 2,
        companyName: "Beta Fabrication",
        currentChallenges: ["Labour and skills shortages", "Production under-utilisation"],
        stakeholderEngagement: expect.any(Array),
        challengeCount: 2,
      }),
    ]);
    expect(superReportResponse.body.mostCommonChallenges[0]).toEqual({
      challenge: "Production under-utilisation",
      companyCount: 2,
    });
    expect(
      superReportResponse.body.companiesByChallenge.find((group: any) => group.challenge === "Production under-utilisation").companies,
    ).toHaveLength(2);

    const radarResponse = await request(app).get("/api/reports/cross-company-radar").query({ companyIds: "1,2" });
    expect(radarResponse.status).toBe(200);
    expect(radarResponse.body.series.map((series: any) => series.label)).toEqual(["Acme Precision", "Beta Fabrication"]);

    const pdfExportResponse = await request(app)
      .get("/api/reports/company/2/export")
      .query({ format: "pdf", template: "board_ready" })
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => callback(null, Buffer.concat(chunks)));
      });
    expect(pdfExportResponse.status).toBe(200);
    expect(pdfExportResponse.headers["content-type"]).toContain("application/pdf");
    expect(pdfExportResponse.headers["content-disposition"]).toContain("beta-fabrication-board-ready-report.pdf");
    const pdfText = pdfExportResponse.body.toString("utf8");
    expect(pdfText).toContain("%PDF-1.4");
    expect(pdfText).toContain("MICM Maturity Hub");
    expect(pdfText).toContain("Executive summary");
    expect(pdfText).toContain("Maturity overview");
    expect(pdfText).toContain("Domain findings");
    expect(pdfText).toContain("Action roadmap");
    expect(pdfText).toContain("Evidence notes");
    expect(pdfText).toContain("Beta evidence note");
    expect(pdfText).toContain("Benchmarking");
    expect(pdfText).toContain("Super Admin benchmarking context");

    signInAs("clerk-admin-a");
    expect((await request(app).get("/api/reports/superadmin")).status).toBe(403);
    expect((await request(app).get("/api/reports/cross-company-radar").query({ companyIds: "1,2" })).status).toBe(403);
  });

  it("composes structured report payloads independently from export format", async () => {
    signInAs("clerk-super");

    const reportResponse = await request(app).get("/api/reports/company/1");
    expect(reportResponse.status).toBe(200);

    const composition = composeCompanyReport(reportResponse.body, "board_ready", "super_admin", companyActionTotals(reportResponse.body.actions));
    expect(composition.templateLabel).toBe("Board-ready report");
    expect(composition.coverSummary.companyName).toBe("Acme Precision");
    expect(composition.executiveSummary.bullets.length).toBeGreaterThan(0);
    expect(composition.maturityOverview.overallScore).toBe(3.5);
    expect(composition.companyInfo.currentStatusDescription).toBe("Scaling output with pressure on cash and delivery.");
    expect(composition.companyInfo.currentChallenges).toContain("Production under-utilisation");
    expect(composition.companyInfo.stakeholderEngagement[0].stakeholder).toBe("QA board sponsor");
    expect(composition.domainFindings.map((finding) => finding.domainName)).toEqual(["Strategy", "Operations"]);
    expect(composition.actionRoadmap.byStatus.not_started).toBe(1);
    expect(composition.coverSummary.evidenceNotes).toBe(1);
    expect(composition.benchmarking.available).toBe(true);
    expect(composition.includedSections).toEqual([
      "cover_summary",
      "executive_summary",
      "maturity_overview",
      "domain_findings",
      "action_roadmap",
      "benchmarking",
    ]);
  });

  it("smoke-tests analytics-adjacent progress, targets, and action summary endpoints without leaking other companies", async () => {
    signInAs("clerk-admin-a");

    const progressResponse = await request(app).get("/api/scores/progress").query({ companyId: 1 });
    expect(progressResponse.status).toBe(200);
    expect(progressResponse.body.cycles.map((cycle: any) => cycle.assessmentId)).toEqual([103]);

    expect((await request(app).get("/api/scores/progress").query({ companyId: 2 })).status).toBe(403);

    const targetsResponse = await request(app).get("/api/targets").query({ companyId: 2 });
    expect(targetsResponse.status).toBe(200);
    expect(targetsResponse.body.map((target: any) => target.companyId)).toEqual([1]);

    const actionSummaryResponse = await request(app).get("/api/actions/summary").query({ companyId: 1 });
    expect(actionSummaryResponse.status).toBe(200);
    expect(actionSummaryResponse.body.companyId).toBe(1);

    expect((await request(app).get("/api/actions/summary").query({ companyId: 2 })).status).toBe(403);
  });

  it("allows Super Admins to manage actions across companies while blocking cross-company references", async () => {
    signInAs("clerk-super");

    const createResponse = await request(app).post("/api/actions").send({
      companyId: 2,
      assessmentId: 202,
      domainId: 2,
      title: "Super Admin action",
      priority: "high",
      assignedUserId: 5,
    });
    expect(createResponse.status).toBe(201);
    expect(createResponse.body.companyId).toBe(2);
    expect(createResponse.body.assignedUserId).toBe(5);

    const wrongAssessmentResponse = await request(app).post("/api/actions").send({
      companyId: 2,
      assessmentId: 103,
      title: "Invalid assessment link",
      priority: "medium",
    });
    expect(wrongAssessmentResponse.status).toBe(400);
    expect(wrongAssessmentResponse.body.error).toContain("Assessment");

    const wrongAssigneeResponse = await request(app).post("/api/actions").send({
      companyId: 2,
      title: "Invalid assignment",
      priority: "medium",
      assignedUserId: 3,
    });
    expect(wrongAssigneeResponse.status).toBe(400);
    expect(wrongAssigneeResponse.body.error).toContain("Assigned user");

    const filteredResponse = await request(app).get("/api/actions").query({ companyId: 2, assessmentId: 202 });
    expect(filteredResponse.status).toBe(200);
    expect(filteredResponse.body.every((action: any) => action.assessmentId === 202)).toBe(true);

    const completeResponse = await request(app).patch("/api/actions/2").send({ status: "completed" });
    expect(completeResponse.status).toBe(200);
    expect(completeResponse.body.completedDate).toBeTruthy();

    const reopenResponse = await request(app).patch("/api/actions/2").send({ status: "in_progress" });
    expect(reopenResponse.status).toBe(200);
    expect(reopenResponse.body.completedDate).toBeNull();

    signInAs("clerk-admin-a");
    const crossCompanyDeleteResponse = await request(app).delete("/api/actions/2");
    expect(crossCompanyDeleteResponse.status).toBe(403);
  });

  it("keeps Programme Intelligence restricted to Super Admins and returns filter metadata", async () => {
    signInAs("clerk-admin-a");
    expect((await request(app).get("/api/reports/programme")).status).toBe(403);

    signInAs("clerk-user-a");
    expect((await request(app).get("/api/reports/programme")).status).toBe(403);

    signInAs("clerk-super");
    const response = await request(app).get("/api/reports/programme");

    expect(response.status).toBe(200);
    expect(response.body.heatmap).toEqual(expect.arrayContaining([
      expect.objectContaining({
        companyId: 1,
        companyName: "Acme Precision",
        sector: "Manufacturing",
        size: "51-200",
        latestCompletedAt: "2026-01-01T00:00:00.000Z",
      }),
      expect.objectContaining({
        companyId: 2,
        companyName: "Beta Fabrication",
        sector: "Manufacturing",
        size: "11-50",
        latestCompletedAt: "2026-01-01T00:00:00.000Z",
      }),
    ]));
  });
});

describe("audit logging foundation", () => {
  beforeEach(() => {
    mock.reset();
  });

  it("records scoped audit events and exposes them only to Super Admins", async () => {
    signInAs("clerk-admin-a");
    const noteResponse = await request(app)
      .post("/api/assessment-criterion-notes")
      .send({ assessmentId: 103, criterionId: 2, note: "Do not place note body in audit metadata" });
    expect(noteResponse.status).toBe(201);

    expect((await request(app).get("/api/audit-logs")).status).toBe(403);

    signInAs("clerk-admin-b");
    await request(app).patch("/api/actions/2").send({ status: "completed" }).expect(200);

    signInAs("clerk-super");
    const companyAResponse = await request(app).get("/api/audit-logs").query({ companyId: 1 });
    expect(companyAResponse.status).toBe(200);
    expect(companyAResponse.body).toEqual([
      expect.objectContaining({
        actorUserId: 2,
        actorRole: "company_admin",
        companyId: 1,
        eventType: "criterion_note.created",
        targetType: "criterion_note",
        metadata: expect.objectContaining({
          assessmentId: 103,
          criterionId: 2,
          authorUserId: 2,
        }),
      }),
    ]);
    expect(JSON.stringify(companyAResponse.body)).not.toContain("Do not place note body");

    const actionResponse = await request(app).get("/api/audit-logs").query({ eventType: "action.updated" });
    expect(actionResponse.status).toBe(200);
    expect(actionResponse.body).toEqual([
      expect.objectContaining({
        actorUserId: 4,
        companyId: 2,
        eventType: "action.updated",
        targetType: "action",
        metadata: expect.objectContaining({
          changedFields: ["status", "completedDate"],
          previousStatus: "in_progress",
          nextStatus: "completed",
        }),
      }),
    ]);
  });

  it("redacts sensitive metadata before audit persistence", () => {
    const authKey = `ses${"sion"}To${"ken"}`;
    const serviceKey = `a${"pi"}Ke${"y"}`;
    const credentialKey = `pass${"wo"}rd`;

    expect(sanitizeAuditMetadata({
      safe: "kept",
      [authKey]: "sample-sensitive-value",
      nested: {
        [serviceKey]: "sample-sensitive-value",
        [credentialKey]: "sample-sensitive-value",
        safeNumber: 4,
      },
    })).toEqual({
      safe: "kept",
      [authKey]: "[redacted]",
      nested: {
        [serviceKey]: "[redacted]",
        [credentialKey]: "[redacted]",
        safeNumber: 4,
      },
    });
  });
});

describe("demo authentication guardrails", () => {
  beforeEach(() => {
    mock.reset();
  });

  afterEach(() => {
    delete process.env.ENABLE_DEMO_AUTH;
    delete process.env.CLERK_SECRET_KEY;
    process.env.NODE_ENV = "test";
    vi.restoreAllMocks();
  });

  it("returns 404 unless demo auth is explicitly enabled outside production", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.ENABLE_DEMO_AUTH;
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    expect((await request(app).get("/api/demo/status")).status).toBe(404);

    const response = await request(app)
      .post("/api/demo/sign-in-token")
      .send({ role: "company_user" });

    expect(response.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps demo sign-in disabled in production even if the flag is set", async () => {
    process.env.NODE_ENV = "production";
    process.env.ENABLE_DEMO_AUTH = "true";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    expect((await request(app).get("/api/demo/status")).status).toBe(404);

    const response = await request(app)
      .post("/api/demo/sign-in-token")
      .send({ role: "company_user" });

    expect(response.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows demo sign-in tokens only when explicitly enabled outside production", async () => {
    process.env.NODE_ENV = "development";
    process.env.ENABLE_DEMO_AUTH = "true";
    process.env.CLERK_SECRET_KEY = "fake_demo_route_test_key";
    mock.state.rows.users.push({
      id: 50,
      clerkUserId: "user_staging_company_user",
      email: "companyuser.demo@micm.local",
      firstName: "Demo",
      lastName: "Company User",
      role: "company_user",
      companyId: 1,
      isActive: true,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ token: "demo-ticket", url: "https://clerk.example/sign-in" }),
    } as Response);

    const statusResponse = await request(app).get("/api/demo/status");
    expect(statusResponse.status).toBe(200);
    expect(statusResponse.body).toEqual({
      enabled: true,
      label: "Development / Staging Demo Access",
      roles: ["super_admin", "company_admin", "company_user"],
    });

    const response = await request(app)
      .post("/api/demo/sign-in-token")
      .send({ role: "company_user" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ token: "demo-ticket", label: "Company User" });
    expect(globalThis.fetch).toHaveBeenCalledOnce();
    expect(JSON.parse((fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string)).toMatchObject({
      user_id: "user_staging_company_user",
      expires_in_seconds: 300,
    });
  });

  it("does not create a Clerk token when seeded demo records are missing", async () => {
    process.env.NODE_ENV = "development";
    process.env.ENABLE_DEMO_AUTH = "true";
    process.env.CLERK_SECRET_KEY = "fake_demo_route_test_key";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await request(app)
      .post("/api/demo/sign-in-token")
      .send({ role: "company_user" });

    expect(response.status).toBe(404);
    expect(response.body.error).toContain("Run staging demo seed first");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
