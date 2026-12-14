import { Router, type IRouter } from "express";
import { db, loadAssessmentQuestions, usersTable, scoresTable, assessmentCyclesTable, domainsTable, assessmentAssigneesTable } from "@workspace/db";
import { eq, and, inArray } from "drizzle-orm";
import {
  ListScoresResponse,
  SubmitScoresBody,
  SubmitScoresResponse,
  GetRadarDataResponse,
  GetProgressOverTimeResponse,
  ListScoresQueryParams,
  GetRadarDataQueryParams,
  GetProgressOverTimeQueryParams,
} from "@workspace/api-zod";
import { requireAuth } from "./auth";
import { aggregateDomains, completedAssessments, completedProgress, cycleScores } from "../lib/completedAssessment";
import { authorizeQuestions, checkQuestionsVersion, QuestionError, questionScoreContext, questionRoute, resolveQuestion } from "../lib/assessmentQuestions";

const router: IRouter = Router();

function formatScore(s: any) {
  return {
    id: s.id,
    assessmentId: s.assessmentId,
    userId: s.userId,
    criterionId: s.criterionId,
    assessmentQuestionId: s.assessmentQuestionId,
    score: s.score,
    notes: s.notes,
    createdAt: s.createdAt instanceof Date ? s.createdAt.toISOString() : s.createdAt,
    updatedAt: s.updatedAt instanceof Date ? s.updatedAt.toISOString() : s.updatedAt,
  };
}

// GET /scores
router.get("/scores", requireAuth, async (req: any, res): Promise<void> => {
  const queryParams = ListScoresQueryParams.safeParse(req.query);
  if (!queryParams.success) { res.status(400).json({ error: queryParams.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const assessmentId = queryParams.data.assessmentId;
  const userId = queryParams.data.userId;

  // Verify access
  const [cycle] = await db.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.id, assessmentId));
  if (!cycle) { res.status(404).json({ error: "Assessment not found" }); return; }
  if (currentUser.role !== "super_admin" && currentUser.companyId !== cycle.companyId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  let scores;
  if (userId) {
    scores = await db.select().from(scoresTable).where(and(eq(scoresTable.assessmentId, assessmentId), eq(scoresTable.userId, userId)));
  } else {
    scores = await db.select().from(scoresTable).where(eq(scoresTable.assessmentId, assessmentId));
  }

  res.json(ListScoresResponse.parse(scores.map(formatScore)));
});

// POST /scores
router.post("/scores", requireAuth, questionRoute(async (req: any, res): Promise<void> => {
  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const parsed = SubmitScoresBody.strict().safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const { assessmentId, scores } = parsed.data;

  const results = await db.transaction(async tx => {
  const [record] = await tx.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.id, assessmentId)).for("update");
  const cycle = await authorizeQuestions(tx, record, currentUser, true);
  if (cycle.status !== "active") throw new QuestionError(400, "Assessment is not active");
  checkQuestionsVersion(cycle, parsed.data.questionsVersion);
  const questions = await loadAssessmentQuestions(tx, assessmentId);
  const resolved = scores.map(input => ({ input, question: resolveQuestion(questions, input) }));
  if (new Set(resolved.map(item => item.question.id)).size !== resolved.length || scores.some(s => !Number.isInteger(s.score))) throw new QuestionError(400, "Submit one whole-number score from 0 to 4 per included question");
  let [assignee] = await tx.select().from(assessmentAssigneesTable).where(
    and(eq(assessmentAssigneesTable.assessmentId, assessmentId), eq(assessmentAssigneesTable.userId, currentUser.id)),
  );
  if (!assignee) {
    if (currentUser.role !== "super_admin") {
      throw new QuestionError(403, "Forbidden");
    }
    [assignee] = await tx.insert(assessmentAssigneesTable).values({
      assessmentId,
      userId: currentUser.id,
    }).returning();
  }

  const results = [];
  for (const { input: scoreInput, question } of resolved) {
    const [existing] = await tx.select().from(scoresTable).where(and(eq(scoresTable.assessmentId, assessmentId), eq(scoresTable.userId, currentUser.id), eq(scoresTable.assessmentQuestionId, question.id)));
    const value = {
      assessmentId,
      userId: currentUser.id,
      criterionId: question.sourceCriterionId,
      assessmentQuestionId: question.id,
      score: scoreInput.score,
      notes: scoreInput.notes,
    };
    const [saved] = existing
      ? await tx.update(scoresTable).set(value).where(eq(scoresTable.id, existing.id)).returning()
      : await tx.insert(scoresTable).values(value).returning();
    results.push(saved);
  }

  // Mark assignee as completed if all criteria scored
  const allCriteria = questions.filter(q => q.isIncluded);
  const allScores = await tx.select().from(scoresTable).where(
    and(eq(scoresTable.assessmentId, assessmentId), eq(scoresTable.userId, currentUser.id))
  );
  if (allCriteria.length > 0 && allCriteria.every(q => allScores.some(s => s.assessmentQuestionId === q.id))) {
    await tx.update(assessmentAssigneesTable)
      .set({ completedAt: new Date() })
      .where(and(
        eq(assessmentAssigneesTable.assessmentId, assessmentId),
        eq(assessmentAssigneesTable.userId, currentUser.id)
      ));
  }
  return results;
  });
  res.json(SubmitScoresResponse.parse(results.map(formatScore)));
}));

// GET /scores/radar
router.get("/scores/radar", requireAuth, async (req: any, res): Promise<void> => {
  const queryParams = GetRadarDataQueryParams.safeParse(req.query);
  if (!queryParams.success) { res.status(400).json({ error: queryParams.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const assessmentId = queryParams.data.assessmentId;
  const allDomains = await db.select().from(domainsTable).orderBy(domainsTable.orderIndex);

  const COLORS = ["#7c9cf5", "#f5a97c", "#9cf5a4", "#f5e97c", "#c47cf5", "#7cf5e5"];

  const series: any[] = [];

  // Multi-user overlay for current assessment
  const requestedUserIds = queryParams.data.userIds ? queryParams.data.userIds.split(",").map(Number).filter(Boolean) : null;
  const compareAssessmentIds = queryParams.data.compareAssessmentIds ? queryParams.data.compareAssessmentIds.split(",").map(Number).filter(Boolean) : null;

  // Helper: check a cycle is accessible to this user (super_admin bypasses)
  const canAccessCycle = (cycle: { companyId: number }) =>
    currentUser.role === "super_admin" || currentUser.companyId === cycle.companyId;

  const [primary] = await db.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.id, assessmentId));
  if (!primary || !canAccessCycle(primary)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const label = (name: string, status: string) => status === "completed" ? name : name + " (provisional)";
  if (requestedUserIds?.length && !compareAssessmentIds?.length) {
    const usersToShow = await db.select().from(usersTable).where(inArray(usersTable.id, requestedUserIds));
    const context = await questionScoreContext(assessmentId);
    for (const [idx, u] of usersToShow.entries()) {
      const scores = await db.select().from(scoresTable).where(and(eq(scoresTable.assessmentId, assessmentId), eq(scoresTable.userId, u.id)));
      series.push({
        label: label([u.firstName, u.lastName].filter(Boolean).join(" ") || u.email, primary.status),
        questionSetSignature: context.signature,
        scores: aggregateDomains(allDomains, context.domainByQuestionId, scores).map(d => d.score),
        color: COLORS[idx % COLORS.length],
      });
    }
  } else {
    for (const [idx, cycleId] of [assessmentId, ...(compareAssessmentIds ?? [])].entries()) {
      const cycle = idx === 0 ? primary : (await db.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.id, cycleId)))[0];
      if (!cycle || !canAccessCycle(cycle)) continue;
      const result = await cycleScores(cycleId, allDomains);
      series.push({
        label: label(cycle.name, cycle.status),
        questionSetSignature: result.questionSetSignature,
        scores: result.domainScores.map(d => d.score),
        color: COLORS[idx % COLORS.length],
      });
    }
  }

  res.json(GetRadarDataResponse.parse({ domains: allDomains.map(d => d.name), series }));
});

// GET /scores/progress
router.get("/scores/progress", requireAuth, async (req: any, res): Promise<void> => {
  const queryParams = GetProgressOverTimeQueryParams.safeParse(req.query);
  if (!queryParams.success) { res.status(400).json({ error: queryParams.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const companyId = queryParams.data.companyId;
  if (currentUser.role !== "super_admin" && currentUser.companyId !== companyId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const cycles = await db.select().from(assessmentCyclesTable)
    .where(and(eq(assessmentCyclesTable.companyId, companyId), eq(assessmentCyclesTable.status, "completed")));
  const selection = await completedAssessments(companyId, cycles);
  res.json(GetProgressOverTimeResponse.parse(await completedProgress(selection)));
});

export default router;
