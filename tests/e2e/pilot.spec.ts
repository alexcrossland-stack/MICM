import { expect, test, type Page } from "@playwright/test";
import type {
  Action, ActionsSummary, AssessmentCycle, AssessmentQuestionSet, AssessmentResults,
  Company, Score, StandardAssessmentQuestionSet, User, UserRole,
} from "../../lib/api-client-react/src/generated/api.schemas";
import { api, denied, signIn, signOut } from "./session";
import { assertFixtures, stagingTarget } from "./staging";
import { checkDownloads } from "./downloads";

const accounts = ["global", "a-admin", "a-user", "a-peer", "b-admin", "b-user", "b-peer", "inactive"] as const;
type Account = typeof accounts[number];
const pages = new Map<Account, Page>();
const members = new Map<Account, User>();
const tenants = ["a", "b"] as const;
type Tenant = typeof tenants[number];
const companies = new Map<Tenant, Company>();
const work = new Map<Tenant, { cycle: AssessmentCycle; action: Action }>();
let draft: AssessmentCycle;
let completed: AssessmentCycle;
let ns: string;

// Authentication is interactive. Share only within one serial run, never between engines.
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }, info) => {
  info.setTimeout(20 * 60_000);
  ns = stagingTarget(process.env).namespace;
  const root = await signIn(browser, "global");
  pages.set("global", root);
  const globalRole = await api<UserRole>(root, "users/me/role");
  expect(globalRole.role).toBe("super_admin");
  const all = await api<Company[]>(root, "companies");
  expect((await api<Company[]>(root, "companies?isActive=false")).length).toBe(0);
  const catalogue = await api<StandardAssessmentQuestionSet>(root, "standard-assessment-questions");
  assertFixtures(ns, all.map(c => c.name), catalogue.questions.map(q => q.name));
  expect(catalogue.includedCount).toBe(2);
  expect(catalogue.questions[0].categoryId).toBe(catalogue.questions[1].categoryId);
  for (const key of tenants) {
    const company = all.find(c => c.name === ns + "-" + key)!;
    expect(company.isActive).toBe(true);
    companies.set(key, company);
  }
  const users = await api<User[]>(root, "users");
  expect(users.length).toBe(accounts.length);
  const cycles = await api<AssessmentCycle[]>(root, "assessments");
  expect(cycles.length).toBe(4);
  draft = cycles.find(c => c.name === ns + "-draft")!;
  completed = cycles.find(c => c.name === "cycle-" + ns.slice(-8))!;
  expect(draft).toMatchObject({ companyId: companies.get("a")!.id, status: "draft", assignedUserIds: [] });
  expect(completed).toMatchObject({ companyId: companies.get("a")!.id, status: "completed" });

  for (const key of accounts) {
    const user = users.find(u => u.firstName === ns && u.lastName === key);
    if (!user) throw new Error("Missing synthetic account: " + key);
    const tenant = key.startsWith("b-") ? "b" : "a";
    const company = key === "global" ? null : companies.get(tenant)!;
    const role = key === "global" ? "super_admin" : key.endsWith("-admin") ? "company_admin" : "company_user";
    expect(user.role).toBe(role);
    expect(user.companyId).toBe(company?.id ?? null);
    expect(user.isActive).toBe(key !== "inactive");
    members.set(key, user);
    const page = pages.get(key) ?? await signIn(browser, key);
    pages.set(key, page);
    const matches = await page.evaluate(id => window.Clerk.user?.id === id, user.clerkUserId);
    expect(matches, "Wrong Clerk identity: " + key).toBe(true);
    if (!user.isActive) {
      await api(page, "users/me/role", [403]);
      await api(page, "assessments", [403]);
      continue;
    }
    expect(await api(page, "users/me/role")).toMatchObject({
      role, userId: user.id, companyId: user.companyId, companyName: company?.name ?? null,
    });
    await expect(page.locator("aside")).toContainText(company?.name ?? "Super Admin");
  }

  for (const key of tenants) {
    const company = companies.get(key)!;
    const userId = members.get(`${key}-user`)!.id;
    const cycle = cycles.find(c => c.name === company.name + "-active")!;
    expect(cycle).toMatchObject({
      companyId: company.id, status: "active", assignedUserIds: [userId],
    });
    const actions = await api<Action[]>(root, "actions?companyId=" + company.id);
    expect(actions.length).toBe(1);
    const [action] = actions;
    expect(action).toMatchObject({
      title: company.name + "-task", companyId: company.id, assessmentId: cycle.id,
      assignedUserId: userId, status: "not_started",
    });
    work.set(key, { cycle, action });
  }
});

test.afterAll(async () => {
  await Promise.all([...pages.values()].map(page => page.context().close()));
});

for (const key of tenants) {
  for (const kind of ["admin", "user", "peer"] as const) {
    test(`${key}-${kind}: navigation, assigned work, totals and direct denials`, async () => {
      const page = pages.get(`${key}-${kind}`)!;
      const company = companies.get(key)!;
      const { cycle, action } = work.get(key)!;
      const other = key === "a" ? "b" : "a";
      const foreign = work.get(other)!;
      const nav = page.getByRole("navigation");
      const admin = kind === "admin";
      const peer = kind === "peer";
      await expect(nav.getByRole("link", { name: /Audit Logs|Programme|Standard Questions|Companies/ })).toHaveCount(0);
      await expect(nav.getByRole("link", { name: /Reports|Users/ })).toHaveCount(admin ? 2 : 0);
      await nav.getByText("Assessments", { exact: true }).click();
      await expect(page.getByRole("heading", { name: "Assessments", exact: true })).toBeVisible();
      const visible = peer ? [] : [cycle];
      if (key === "a" && !peer) visible.push(completed);
      if (key === "a" && admin) visible.push(draft);
      await expect(page.locator("main h3")).toHaveCount(visible.length);
      for (const item of visible) await expect(page.getByRole("heading", { name: item.name })).toBeVisible();
      const start = Date.now();
      const list = await api<AssessmentCycle[]>(page, "assessments");
      process.stdout.write(`${key}-${kind} assessment list (ms): ${Date.now() - start}\n`);
      expect(list.map(c => c.id).sort()).toEqual(visible.map(c => c.id).sort());
      await nav.getByText("Actions", { exact: true }).click();
      await expect(page.getByRole("heading", { name: "Actions", exact: true })).toBeVisible();
      await expect(page.locator("main h3")).toHaveText(peer ? [] : [action.title]);
      const tasks = await api<Action[]>(page, "actions");
      expect(tasks.map(a => a.id)).toEqual(peer ? [] : [action.id]);
      const counts = await api<ActionsSummary>(page, "actions/summary?companyId=" + company.id);
      expect(counts.total).toBe(peer ? 0 : 1);

      const foreignReport = "reports/company/" + companies.get(other)!.id;
      for (const path of [
        "audit-logs", "reports/programme", "standard-assessment-questions",
        foreignReport, foreignReport + "/export?format=csv&template=board_ready",
        "actions/" + foreign.action.id, "assessments/" + foreign.cycle.id,
        "scores?assessmentId=" + foreign.cycle.id,
        "assessment-criterion-notes?assessmentId=" + foreign.cycle.id,
      ]) await denied(page, path);
      if (admin) {
        await nav.getByText("Reports").click();
        await expect(page.getByRole("button", { name: "Download" })).toBeVisible();
      } else {
        await denied(page, "reports/company/" + company.id);
        await denied(page, "reports/company/" + company.id + "/export?format=csv&template=board_ready");
      }
      if (peer) {
        await denied(page, "assessments/" + cycle.id);
        await denied(page, "assessments/" + cycle.id + "/results");
        await denied(page, "assessment-criterion-notes?assessmentId=" + cycle.id);
        await denied(page, "scores?assessmentId=" + cycle.id);
        await denied(page, "actions/" + action.id);
      } else {
        expect(await api(page, "assessments/" + cycle.id)).toMatchObject({ id: cycle.id, companyId: company.id });
        expect(await api(page, "actions/" + action.id)).toMatchObject({ id: action.id, companyId: company.id });
      }
    });
  }
}

test("A: historical snapshot, named-score isolation, evidence, chart and gap", async () => {
  const admin = pages.get("a-admin")!;
  const user = pages.get("a-user")!;
  const path = "assessments/" + completed.id;
  const old = await api<AssessmentQuestionSet>(admin, path + "/questions");
  const next = await api<AssessmentQuestionSet>(admin, `assessments/${draft.id}/questions`);
  expect(old.questions.map(q => q.name)).toEqual([ns + "-original", ns + "-two"]);
  expect(next.questions.map(q => q.name)).toEqual([ns + "-one", ns + "-two"]);
  expect(next.signature).not.toBe(old.signature);
  const scorePath = "scores?assessmentId=" + completed.id;
  const scores = await api<Score[]>(pages.get("global")!, scorePath);
  expect(scores).toHaveLength(4);
  for (const [key, values] of [["global", [0, 2]], ["a-user", [2, 4]]] as const) {
    const own = scores.filter(s => s.userId === members.get(key)!.id);
    expect(old.questions.map(q => own.find(s => s.assessmentQuestionId === q.id)?.score)).toEqual(values);
  }
  const first = old.questions[0];
  const localId = members.get("a-user")!.id;
  for (const viewer of [admin, user]) {
    const localScores = await api<Score[]>(viewer, scorePath);
    expect(localScores.map(score => score.userId)).toEqual([localId, localId]);
    const results = await api<AssessmentResults>(viewer, path + "/results");
    expect(results.userScores.map(row => row.userId)).toEqual([localId]);
    expect(results.aggregateScores.find(row => row.domainId === first.domainId)?.score).toBe(2);
  }
  await admin.goto("/" + path);
  await expect(admin.locator(".recharts-polar-angle-axis")).toContainText(first.domainName);
  const row = admin.getByRole("row").filter({ hasText: first.domainName });
  await expect(row.getByRole("cell").last()).toHaveText("2.0");
  await expect(admin.getByText("evidence-" + ns.slice(-8), { exact: true })).toBeVisible();
  await admin.getByRole("link", { name: "View Gap Analysis" }).click();
  await expect(admin).toHaveURL(stagingTarget(process.env).origin + "/analytics?companyId=" + completed.companyId);
  await admin.getByRole("tab", { name: "Targets" }).click();
  await expect(admin.getByText("Gap to Target", { exact: true })).toBeVisible();
  await expect(admin.getByText("Current: 2.0", { exact: true })).toBeVisible();
  await expect(admin.getByText("Target: 3.0", { exact: true })).toBeVisible();
});

test("A admin: board report downloads contain the completed result", async () => {
  const page = pages.get("a-admin")!;
  const company = companies.get("a")!.name;
  await page.goto("/reports");
  await checkDownloads(page, company, completed.name, "evidence-" + ns.slice(-8), companies.get("b")!.name);
});

test("global: programme and audit filters, keyboard navigation and responsive layout", async () => {
  const root = pages.get("global")!;
  const nav = root.getByRole("navigation");
  await nav.getByRole("link", { name: "Programme" }).press("Enter");
  await expect(root.getByText("Maturity Heatmap", { exact: true })).toBeVisible();
  await nav.getByRole("link", { name: "Audit Logs" }).press("Enter");
  await root.getByLabel("Company ID").fill(String(completed.companyId));
  await root.getByLabel("Event type").fill("report.exported");
  await expect(root.getByText("report.exported", { exact: true }).first()).toBeVisible();
  await root.goto("/assessments?companyId=" + completed.companyId);
  await expect(root.getByRole("heading", { name: completed.name })).toBeVisible();
  for (const width of [390, 768, 1280]) {
    await root.setViewportSize({ width, height: 900 });
    await expect.poll(() => root.locator("main").evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  }
});

test("all accounts: sign out and Back cannot restore protected content", async () => {
  for (const [key, page] of pages) await test.step(key, () => signOut(page));
});
