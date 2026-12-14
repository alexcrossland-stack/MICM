import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import {
  usersTable, companiesTable, assessmentCyclesTable, actionsTable,
  domainsTable, type AssessmentCycle,
} from "@workspace/db";
import { eq } from "drizzle-orm";
import { aggregateDomains, completedAssessments as selectCompanyCompletions, cycleScores } from "../lib/completedAssessment";
import { requireAuth } from "./auth";
import { questionScoreContext } from "../lib/assessmentQuestions";
import { GetProgrammeIntelligenceQueryParams } from "@workspace/api-zod";

const router: IRouter = Router();

// GET /reports/programme
router.get("/reports/programme", requireAuth, async (req: any, res): Promise<void> => {
  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser || currentUser.role !== "super_admin") {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const allDomains = await db.select().from(domainsTable).orderBy(domainsTable.orderIndex);
  const allCompanies = await db.select().from(companiesTable).where(eq(companiesTable.isActive, true));
  const query = GetProgrammeIntelligenceQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: "Invalid question-set filter" }); return; }
  const cyclesByCompany = new Map<number, AssessmentCycle[]>();
  const selections = new Map<number, Awaited<ReturnType<typeof selectCompanyCompletions>>>();
  const contexts = new Map<number, Awaited<ReturnType<typeof questionScoreContext>>>();
  const cohortMap = new Map<string, { signature: string; questionCount: number; companiesScored: number }>();
  for (const company of allCompanies) {
    const cycles = await db.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.companyId, company.id));
    cyclesByCompany.set(company.id, cycles);
    const selection = await selectCompanyCompletions(company.id, cycles);
    selections.set(company.id, selection);
    const { latest } = selection;
    if (latest) {
      const context = await questionScoreContext(latest.id);
      contexts.set(company.id, context);
      const cohort = cohortMap.get(context.signature) ?? { signature: context.signature, questionCount: context.questions.length, companiesScored: 0 };
      cohort.companiesScored++;
      cohortMap.set(context.signature, cohort);
    }
  }
  const questionSetCohorts = [...cohortMap.values()].sort((a,b) => b.companiesScored-a.companiesScored || a.signature.localeCompare(b.signature));
  const selectedQuestionSetSignature = query.data.questionSetSignature ?? questionSetCohorts[0]?.signature ?? null;
  if (query.data.questionSetSignature && !cohortMap.has(query.data.questionSetSignature)) { res.status(400).json({ error: "Question-set cohort not found" }); return; }

  // Domain score accumulation for benchmarks
  const domainScoreAccum: Record<number, number[]> = {};
  for (const d of allDomains) domainScoreAccum[d.id] = [];

  const heatmap: any[] = [];
  const riskCompanies: any[] = [];

  let totalActions = 0;
  let completedActions = 0;
  let totalAssessments = 0;
  let completedAssessments = 0;
  let companiesWithCompletedAssessments = 0;

  const allScores: number[] = [];

  for (const company of allCompanies) {
    const cycles = cyclesByCompany.get(company.id) ?? [];
    totalAssessments += cycles.length;
    const completed = cycles.filter((c: any) => c.status === "completed");
    completedAssessments += completed.length;

    const companyActions = await db.select().from(actionsTable).where(eq(actionsTable.companyId, company.id));
    totalActions += companyActions.length;
    completedActions += companyActions.filter((a: any) => a.status === "completed").length;

    // Risk: no assessments at all
    if (cycles.length === 0) {
      riskCompanies.push({
        companyId: company.id,
        companyName: company.name,
        riskType: "no_assessments",
        detail: "No assessments have been started",
      });
    } else if (completed.length === 0) {
      riskCompanies.push({
        companyId: company.id,
        companyName: company.name,
        riskType: "no_completed_assessments",
        detail: `${cycles.length} assessment${cycles.length > 1 ? "s" : ""} started, none completed`,
      });
    }

    const { latest, summary } = selections.get(company.id)!;
    const context = contexts.get(company.id);
    const result = latest && await cycleScores(latest.id, allDomains, context);
    const domainScores = result?.domainScores ?? aggregateDomains(allDomains, {}, []);
    if (context?.signature === selectedQuestionSetSignature) {
      for (const d of domainScores) {
        if (d.score == null) continue;
        allScores.push(d.score);
        domainScoreAccum[d.domainId].push(d.score);
      }
    }

    if (completed.length > 0) {
      companiesWithCompletedAssessments++;
      // Risk: low action completion (>5 actions, <20% completed)
      if (companyActions.length > 5) {
        const compCompletedRatio = companyActions.filter((a: any) => a.status === "completed").length / companyActions.length;
        if (compCompletedRatio < 0.2) {
          riskCompanies.push({
            companyId: company.id,
            companyName: company.name,
            riskType: "low_action_completion",
            detail: `${Math.round(compCompletedRatio * 100)}% of ${companyActions.length} actions completed`,
          });
        }
      }
    }

    if (!contexts.has(company.id) || contexts.get(company.id)?.signature === selectedQuestionSetSignature) heatmap.push({
      companyId: company.id,
      companyName: company.name,
      sector: company.sector ?? null,
      size: company.size ?? null,
      ...summary,
      overallScore: result?.overallScore ?? null,
      domainScores,
    });
  }

  // Sort heatmap: companies with scores descending, then no-data at bottom
  heatmap.sort((a, b) => {
    if (a.overallScore == null && b.overallScore == null) return 0;
    if (a.overallScore == null) return 1;
    if (b.overallScore == null) return -1;
    return b.overallScore - a.overallScore;
  });

  // Domain benchmarks
  const domainBenchmarks = allDomains.map((d) => {
    const arr = domainScoreAccum[d.id];
    if (!arr || arr.length === 0) {
      return { domainId: d.id, domainName: d.name, averageScore: null, minScore: null, maxScore: null, companiesScored: 0 };
    }
    const avg = Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100;
    const min = Math.round(Math.min(...arr) * 100) / 100;
    const max = Math.round(Math.max(...arr) * 100) / 100;
    return { domainId: d.id, domainName: d.name, averageScore: avg, minScore: min, maxScore: max, companiesScored: arr.length };
  });

  // KPIs
  const averageMaturity = allScores.length > 0
    ? Math.round((allScores.reduce((a, b) => a + b, 0) / allScores.length) * 100) / 100
    : null;

  const benchmarksWithScores = domainBenchmarks.filter((b) => b.averageScore != null);
  const weakestDomain = benchmarksWithScores.length > 0
    ? benchmarksWithScores.reduce((a, b) => (a.averageScore! < b.averageScore! ? a : b)).domainName
    : null;
  const strongestDomain = benchmarksWithScores.length > 0
    ? benchmarksWithScores.reduce((a, b) => (a.averageScore! > b.averageScore! ? a : b)).domainName
    : null;

  const actionCompletionRate = totalActions > 0 ? Math.round((completedActions / totalActions) * 100) : null;
  const assessmentCompletionRate = totalAssessments > 0
    ? Math.round((completedAssessments / totalAssessments) * 100)
    : null;

  res.json({
    selectedQuestionSetSignature,
    questionSetCohorts,
    comparisonNotice: questionSetCohorts.length > 1 ? "Different questions are not directly comparable. Maturity scores and heatmap use the selected question set; operational counts cover all companies." : "Maturity comparisons use matching question sets.",
    kpis: {
      participatingCompanies: allCompanies.length,
      companiesWithCompletedAssessments,
      averageMaturity,
      actionCompletionRate,
      assessmentCompletionRate,
      weakestDomain,
      strongestDomain,
    },
    heatmap,
    domainBenchmarks,
    riskCompanies,
    domains: allDomains.map((d) => d.name),
  });
});

export default router;
