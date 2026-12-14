import type { Page, Route } from "@playwright/test";
import { resolve } from "node:path";
import { generateCompanyReportExport } from "../../artifacts/api-server/src/lib/reportExports";

function report(format: "csv" | "pdf" | "xlsx") {
  const domain = { domainId: 1, domainName: "Strategy", score: 2, band: "Weak" };
  const coverSummary = {
    companyId: 1, companyName: "synthetic", latestAssessmentName: "cycle-1234abcd",
    latestAssessmentId: 7, completionLabel: "2026-01-02T00:00:00.000Z",
    latestOverallScore: 2, completedAssessments: 1, totalAssessments: 1,
    sector: null, openActions: 0, evidenceNotes: 1,
  };
  return generateCompanyReportExport({
    template: "board_ready", templateLabel: "Board-ready report", audience: "company_admin",
    coverSummary,
    companyInfo: { currentStatusDescription: null, currentChallenges: [], stakeholderEngagement: [], challengeCount: 0 },
    questionSet: null,
    executiveSummary: { headline: "Fixture", bullets: [] },
    maturityOverview: { overallScore: 2, domainScores: [domain] },
    domainFindings: [{ ...domain, finding: "Fixture" }],
    evidenceNotes: { totalNotes: 1, preview: [{
      note: "evidence-1234abcd", authorName: "Test", createdAt: "2026-01-01", questionLabel: "Planning",
    }] },
    actionRoadmap: { totalActions: 0, byStatus: {}, priorityActions: [] },
    benchmarking: { available: false, summary: "" },
    includedSections: ["maturity_overview", "domain_findings", "action_roadmap"],
  }, format);
}

export function retainedAssignments(existing: number[], requested: number[]) {
  return [...new Set([...existing.filter(id => id === 1), ...requested])];
}

export async function simulate(page: Page, respondent?: Page) {
  const company = { id: 1, name: "Synthetic", isActive: true };
  const users = ["Respondent", "Inactive"].map((lastName, index) => ({
    id: index + 2, firstName: "Test", lastName, role: "company_user", companyId: 1, isActive: !index,
  }));
  const questions = [11, 12].map(id => ({
    id, name: "Criterion " + id, domainId: 1, domainName: "Strategy", domainOrder: 0,
    categoryId: 1, categoryName: "Planning", categoryOrder: 0, orderIndex: id, isIncluded: true,
  }));
  const state = {
    change: null as unknown,
    created: null as { name: string } | null,
    status: "draft",
    scores: [] as { assessmentQuestionId: number; score: number }[],
    respondentScores: [] as { assessmentQuestionId: number; score: number }[],
    assigned: [] as number[],
    note: null as { note: string } | null,
    action: { id: 8, title: "Synthetic task", priority: "medium", status: "not_started", companyId: 1 },
  };
  // Nothing falls through to the network. These responses drive the UI, not server policy tests.
  const handler = (userId: 1 | 2) => (route: Route) => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin !== "https://pilot.invalid") return route.abort();
    if (request.isNavigationRequest()) return route.fulfill({ path: resolve(".local/pilot-ui/index.html") });
    if (/^\/assets\/[\w.-]+$/.test(pathname)) {
      return route.fulfill({ path: resolve(".local/pilot-ui" + pathname) });
    }
    const reply = (json: unknown, status = 200) => route.fulfill({ status, json });
    const data = request.postDataJSON();
    const cycle = () => {
      const visible = state.assigned.filter(id => userId === 1 || id === userId);
      return {
        ...state.created, id: 7, companyId: 1, status: state.status, questionsVersion: 1,
        createdAt: "2026-01-01T00:00:00Z", assignedUserIds: visible,
        completedUserIds: visible.filter(id => {
          const answers = id === 1 ? state.scores : state.respondentScores;
          return questions.every(q => answers.some(answer => answer.assessmentQuestionId === q.id));
        }),
      };
    };
    switch (request.method() + " " + pathname) {
      case "GET /api/users/me/role": return reply(userId === 1
        ? { userId, role: "super_admin", companyId: null }
        : { userId, role: "company_user", companyId: 1, companyName: company.name });
      case "GET /api/companies": return reply([company]);
      case "GET /api/reports/company/1":
        return reply({ company, assessmentCycles: [], actions: [], criterionNotes: [] });
      case "GET /api/reports/company/1/export": {
        const params = new URL(request.url()).searchParams;
        const format = params.get("format");
        if (params.get("template") !== "board_ready" || (format !== "csv" && format !== "pdf" && format !== "xlsx")) {
          return reply({ error: "Invalid export" }, 400);
        }
        const { body, contentType, fileName } = report(format);
        return route.fulfill({ body, contentType, headers: { "Content-Disposition": `attachment; filename="${fileName}"` } });
      }
      case "GET /api/users":
      case "GET /api/companies/1/users": return reply(users);
      case "GET /api/assessments": return reply(state.created ? [cycle()] : []);
      case "POST /api/assessments":
        state.created = data;
        return reply(cycle(), 201);
      case "GET /api/assessments/7": return reply(cycle());
      case "PATCH /api/assessments/7":
        if (data.status === "completed" && (state.respondentScores.length !== 2 || state.scores.length !== 2)) {
          return reply({ error: "Missing required scores" }, 400);
        }
        state.status = data.status;
        return reply(cycle());
      case "GET /api/assessments/7/questions": return reply({ questions, version: 1, includedCount: 2 });
      case "POST /api/assessments/7/assign":
        state.assigned = retainedAssignments(state.assigned, data.userIds);
        return reply(cycle());
      case "GET /api/scores": {
        const requested = new URL(request.url()).searchParams.get("userId");
        return reply([
          ...state.scores.map(s => ({ ...s, userId: 1 })),
          ...state.respondentScores.map(s => ({ ...s, userId: 2 })),
        ].filter(s => (userId === 1 || s.userId === userId) && (!requested || s.userId === Number(requested))));
      }
      case "POST /api/scores":
        if (userId === 2) state.respondentScores = data.scores;
        else state.scores = data.scores;
        if (!state.assigned.includes(userId)) state.assigned.push(userId);
        return reply(data.scores);
      case "GET /api/assessment-criterion-notes": return reply(state.note ? [state.note] : []);
      case "POST /api/assessment-criterion-notes":
        state.note = { ...data, id: 1, authorName: "Test Global", createdAt: "2026-01-02T00:00:00Z" };
        return reply(state.note, 201);
      case "GET /api/actions": return reply([state.action]);
      case "PATCH /api/actions/8":
        Object.assign(state.action, data);
        return reply(state.action);
      case "GET /api/domains": return reply([{ id: 1, name: "Strategy", categories: [{ id: 1, name: "Planning" }] }]);
      case "GET /api/standard-assessment-questions":
        return reply({ questions, version: "a".repeat(64), includedCount: 2 });
      case "PUT /api/standard-assessment-questions": {
        const firstTry = !state.change;
        state.change = data;
        return firstTry ? reply({ error: "Synthetic rejection" }, 400)
          : reply({ ...data, version: "b".repeat(64), includedCount: 2 });
      }
      case "GET /api/targets": return reply([]);
      case "GET /api/scores/radar": return reply({ domains: [], series: [] });
      case "GET /api/scores/progress": return reply({ cycles: [] });
      case "GET /api/assessments/7/results": return reply({ userScores: [], aggregateScores: [], criterionNotes: [] });
      default: return reply({ error: "Not a simulated endpoint" }, 404);
    }
  };
  await page.context().route("**/*", handler(1));
  if (respondent) await respondent.context().route("**/*", handler(2));
  return state;
}
