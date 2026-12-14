import { Router, type IRouter } from "express";
import { db, loadAssessmentQuestions } from "@workspace/db";
import { usersTable, scoresTable, assessmentCyclesTable, domainsTable, assessmentAssigneesTable } from "@workspace/db";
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
import { cycleScope, participantIds, scoreScope } from "../lib/workScope";
import { requireAuth } from "./auth";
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

  const [cycle] = await db.select().from(assessmentCyclesTable).where(and(
    eq(assessmentCyclesTable.id, assessmentId), cycleScope(currentUser),
  ));
  if (!cycle) { res.status(404).json({ error: "Assessment not found" }); return; }

  const scores = await db.select().from(scoresTable).where(and(
    scoreScope(cycle, currentUser), userId != null ? eq(scoresTable.userId, userId) : undefined,
  ));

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
    if (!resolved.length) return [];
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

  const ids = (value?: string | null) => value?.split(",").map(Number).filter(Number.isSafeInteger) ?? [];
  const compareIds = ids(queryParams.data.compareAssessmentIds);
  const cycleIds = [...new Set([assessmentId, ...compareIds])];
  const cycles = await db.select().from(assessmentCyclesTable).where(and(
    cycleScope(currentUser), inArray(assessmentCyclesTable.id, cycleIds),
  ));
  const primary = cycles.find(c => c.id === assessmentId);
  if (!primary) { res.status(404).json({ error: "Assessment not found" }); return; }

  const series = [];
  for (const id of cycleIds) {
    const cycle = cycles.find(c => c.id === id);
    if (!cycle) continue;
    const context = await questionScoreContext(id);
    const overlay = !compareIds.length && queryParams.data.userIds;
    const users = overlay ? await db.select().from(usersTable).where(and(
      inArray(usersTable.id, participantIds(cycle, currentUser)),
      inArray(usersTable.id, ids(queryParams.data.userIds)),
    )) : [];
    const scores = await db.select().from(scoresTable).where(and(
      scoreScope(cycle), overlay ? inArray(scoresTable.userId, users.map(u => u.id)) : undefined,
    ));
    for (const user of overlay ? users : [null]) {
      const domainMap: Record<number, number[]> = {};
      for (const s of scores) {
        if (user && s.userId !== user.id) continue;
        const domainId = context.domainByQuestionId[s.assessmentQuestionId];
        if (domainId) (domainMap[domainId] ??= []).push(s.score);
      }
      series.push({
        label: user ? [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email : cycle.name,
        questionSetSignature: context.signature,
        scores: allDomains.map(d => {
          const values = domainMap[d.id];
          return values ? Math.round(values.reduce((a, b) => a + b, 0) / values.length * 100) / 100 : null;
        }),
        color: COLORS[series.length % COLORS.length],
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

  const cycles = await db.select().from(assessmentCyclesTable).where(cycleScope(currentUser, companyId)).orderBy(assessmentCyclesTable.createdAt);
  const allDomains = await db.select().from(domainsTable).orderBy(domainsTable.orderIndex);

  const cycleProgressData = [];
  for (const cycle of cycles) {
    const scoreContext = await questionScoreContext(cycle.id);
    const scores = await db.select().from(scoresTable).where(scoreScope(cycle));
    const domainMap: Record<number, number[]> = {};
    for (const s of scores) {
      const dId = scoreContext.domainByQuestionId[s.assessmentQuestionId];
      if (dId) { if (!domainMap[dId]) domainMap[dId] = []; domainMap[dId].push(s.score); }
    }
    const domainScores = allDomains.map(d => {
      const arr = domainMap[d.id];
      const avg = arr && arr.length > 0 ? Math.round(arr.reduce((a: number, b: number) => a + b, 0) / arr.length * 100) / 100 : null;
      return {
        domainId: d.id,
        domainName: d.name,
        score: avg,
        band: avg != null ? (avg <= 1 ? "Critical" : avg <= 2 ? "Weak" : avg <= 3 ? "Developing" : "Strong") : null,
      };
    });
    const validScores = domainScores.filter(d => d.score != null).map(d => d.score as number);
    const overallScore = validScores.length > 0 ? Math.round(validScores.reduce((a, b) => a + b, 0) / validScores.length * 100) / 100 : null;
    cycleProgressData.push({
      assessmentId: cycle.id,
      assessmentName: cycle.name,
      questionSetSignature: scoreContext.signature,
      completedAt: cycle.updatedAt instanceof Date ? cycle.updatedAt.toISOString() : cycle.updatedAt,
      domainScores,
      overallScore,
    });
  }

  res.json(GetProgressOverTimeResponse.parse({ cycles: cycleProgressData }));
});

export default router;
