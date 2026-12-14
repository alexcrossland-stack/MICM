import { Router, type IRouter } from "express";
import { db, createQuestionSnapshot, loadAssessmentQuestions, questionTree, type QuestionDatabase } from "@workspace/db";
import { activeCompanyIds, lockActiveScope } from "../lib/companyAccess";
import { usersTable, assessmentCyclesTable, assessmentAssigneesTable, scoresTable, domainsTable, type User, type AssessmentCycle } from "@workspace/db";
import { eq, and, inArray, sql } from "drizzle-orm";
import {
  ListAssessmentsResponse,
  CreateAssessmentBody,
  GetAssessmentParams,
  GetAssessmentResponse,
  UpdateAssessmentParams,
  UpdateAssessmentBody,
  AssignAssessmentParams,
  AssignAssessmentBody,
  GetAssessmentResultsParams,
  GetAssessmentResultsResponse,
  ListAssessmentsQueryParams,
} from "@workspace/api-zod";
import { cycleScope, visibleAssignments, scoreScope, participantIds } from "../lib/workScope";
import { listVisibleNotes } from "../lib/criterionNotes";
import { requireAuth } from "./auth";
import { recordAuditEvent } from "../lib/audit";
import { aggregateDomains } from "../lib/completedAssessment";
import { authorizeQuestions, checkQuestionsVersion, hasQuestionResponses, QuestionError, questionRoute, questionScoreContext, questionSetPayload } from "../lib/assessmentQuestions";

const router: IRouter = Router();

type MissingScoreSection = {
  userId: number | null;
  userName: string;
  domainId: number | null;
  domainName: string | null;
  categoryId: number | null;
  categoryName: string | null;
  missingCriteriaCount: number;
  missingCriteria: string[];
};

function formatUserName(user: any) {
  return [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email || `User ${user.id}`;
}

async function buildAssessmentCycle(cycle: AssessmentCycle, actor: User, store: QuestionDatabase = db) {
  const assignees = await visibleAssignments(cycle, actor, store);
  return {
    id: cycle.id,
    companyId: cycle.companyId,
    name: cycle.name,
    description: cycle.description,
    status: cycle.status,
    completedAt: cycle.completedAt?.toISOString() ?? null,
    questionsVersion: cycle.questionsVersion,
    startDate: cycle.startDate instanceof Date ? cycle.startDate.toISOString() : cycle.startDate,
    endDate: cycle.endDate instanceof Date ? cycle.endDate.toISOString() : cycle.endDate,
    assignedUserIds: assignees.map((a: any) => a.userId),
    completedUserIds: assignees.filter((a: any) => a.completedAt != null).map((a: any) => a.userId),
    createdAt: cycle.createdAt instanceof Date ? cycle.createdAt.toISOString() : cycle.createdAt,
    updatedAt: cycle.updatedAt instanceof Date ? cycle.updatedAt.toISOString() : cycle.updatedAt,
  };
}

// Both the review hint and the locked completion check use snapshot answer
// presence, not score values or the assignment's completion timestamp.
async function scoredQuestionsByUser(store: QuestionDatabase, assessmentId: number, userIds: number[]) {
  const answers = await store.select({
    userId: scoresTable.userId, questionId: scoresTable.assessmentQuestionId,
  }).from(scoresTable).where(and(eq(scoresTable.assessmentId, assessmentId), inArray(scoresTable.userId, userIds)));
  const byUser = new Map<number, Set<number>>();
  for (const { userId, questionId } of answers) {
    if (questionId == null) continue;
    const answered = byUser.get(userId) ?? new Set<number>();
    answered.add(questionId);
    byUser.set(userId, answered);
  }
  return byUser;
}

async function hiddenReadiness(assessmentId: number, visibleIds: number[]) {
  const visible = new Set(visibleIds);
  const assigned = await db.select({ userId: assessmentAssigneesTable.userId }).from(assessmentAssigneesTable)
    .where(eq(assessmentAssigneesTable.assessmentId, assessmentId));
  const hiddenIds = assigned.map(a => a.userId).filter(id => !visible.has(id));
  if (!hiddenIds.length) return { hasHiddenRespondents: false };

  const required = (await loadAssessmentQuestions(db, assessmentId)).filter(q => q.isIncluded);
  const answered = await scoredQuestionsByUser(db, assessmentId, hiddenIds);
  return {
    hasHiddenRespondents: true,
    hiddenRespondentsReady: required.length > 0 && hiddenIds.every(id => required.every(q => answered.get(id)?.has(q.id))),
  };
}

async function getMissingScoreSections(cycle: AssessmentCycle, actor: User, store: QuestionDatabase): Promise<MissingScoreSection[]> {
  const assessmentId = cycle.id;
  const assignees = await store.select().from(assessmentAssigneesTable).where(eq(assessmentAssigneesTable.assessmentId, assessmentId));
  const allCriteria = (await loadAssessmentQuestions(store, assessmentId)).filter(q => q.isIncluded);
  const allDomains = questionTree(allCriteria);
  const allCategories = allDomains.flatMap(d => d.categories);

  if (assignees.length === 0) {
    return [{
      userId: null,
      userName: "No assigned users",
      domainId: null,
      domainName: null,
      categoryId: null,
      categoryName: null,
      missingCriteriaCount: allCriteria.length,
      missingCriteria: allCriteria.map((criterion: any) => criterion.name),
    }];
  }

  const users = await store.select().from(usersTable).where(inArray(usersTable.id, participantIds(cycle, actor)));
  const userById = new Map(users.map((user: any) => [user.id, user]));
  const domainById = new Map(allDomains.map((domain: any) => [domain.id, domain]));
  const categoriesById = new Map(allCategories.map((category: any) => [category.id, category]));
  const criteriaByCategoryId = new Map<number, any[]>();

  for (const criterion of allCriteria) {
    const group = criteriaByCategoryId.get(criterion.categoryId) ?? [];
    group.push(criterion);
    criteriaByCategoryId.set(criterion.categoryId, group);
  }

  const missingSections: MissingScoreSection[] = [];
  const answered = await scoredQuestionsByUser(store, assessmentId, assignees.map(a => a.userId));
  for (const assignee of assignees) {
    const user = userById.get(assignee.userId);
    const scoredCriteria = answered.get(assignee.userId) ?? new Set<number>();

    for (const category of allCategories) {
      const categoryCriteria = criteriaByCategoryId.get(category.id) ?? [];
      const missingCriteria = categoryCriteria.filter((criterion: any) => !scoredCriteria.has(criterion.id));
      if (missingCriteria.length === 0) continue;

      const domain = domainById.get(category.domainId);
      missingSections.push({
        userId: user?.id ?? null,
        userName: user ? formatUserName(user) : "Other participant",
        domainId: domain?.id ?? null,
        domainName: domain?.name ?? null,
        categoryId: category.id,
        categoryName: category.name,
        missingCriteriaCount: missingCriteria.length,
        missingCriteria: missingCriteria.map((criterion: any) => criterion.name),
      });
    }
  }

  return missingSections;
}

// GET /assessments
router.get("/assessments", requireAuth, async (req: any, res): Promise<void> => {
  const queryParams = ListAssessmentsQueryParams.safeParse(req.query);
  if (!queryParams.success) { res.status(400).json({ error: queryParams.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const cycles = await db.select().from(assessmentCyclesTable).where(and(
    cycleScope(currentUser, queryParams.data.companyId),
    currentUser.role === "super_admin" && queryParams.data.companyId == null
      ? inArray(assessmentCyclesTable.companyId, activeCompanyIds()) : undefined,
  ));
  const result = await Promise.all(cycles.map(cycle => buildAssessmentCycle(cycle, currentUser)));
  res.json(ListAssessmentsResponse.parse(result));
});

// POST /assessments
router.post("/assessments", requireAuth, questionRoute(async (req: any, res): Promise<void> => {
  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser || (currentUser.role !== "super_admin" && currentUser.role !== "company_admin")) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const parsed = CreateAssessmentBody.strict().safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  if (currentUser.role === "company_admin" && currentUser.companyId !== parsed.data.companyId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const cycle = await db.transaction(async tx => {
  await lockActiveScope(tx, parsed.data.companyId, currentUser);
  const [created] = await tx.insert(assessmentCyclesTable).values({
    companyId: parsed.data.companyId,
    name: parsed.data.name,
    description: parsed.data.description,
    startDate: parsed.data.startDate ? new Date(parsed.data.startDate) : undefined,
    endDate: parsed.data.endDate ? new Date(parsed.data.endDate) : undefined,
    questionsVersion: 1,
    questionsOrigin: "catalogue_copy",
  }).returning();
  await createQuestionSnapshot(tx, created.id);
  await recordAuditEvent(req, { currentUser, companyId: created.companyId, eventType: "assessment.questions_created", targetType: "assessment", targetId: created.id, metadata: { nextVersion: 1, source: "catalogue_copy" } }, tx);
  return created;
  });

  res.status(201).json(GetAssessmentResponse.parse(await buildAssessmentCycle(cycle, currentUser)));
}));

// GET /assessments/:id
router.get("/assessments/:id", requireAuth, async (req: any, res): Promise<void> => {
  const params = GetAssessmentParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const [cycle] = await db.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.id, params.data.id));
  if (!cycle) { res.status(404).json({ error: "Assessment not found" }); return; }

  if (currentUser.role !== "super_admin" && currentUser.companyId !== cycle.companyId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  if (currentUser.role === "company_user") {
    const [assigned] = await db.select({ id: assessmentCyclesTable.id }).from(assessmentCyclesTable)
      .where(and(eq(assessmentCyclesTable.id, cycle.id), cycleScope(currentUser)));
    if (!assigned) { res.status(404).json({ error: "Assessment not found" }); return; }
  }
  const detail = await buildAssessmentCycle(cycle, currentUser);
  const readiness = currentUser.role === "company_admin" && cycle.status === "active"
    ? await hiddenReadiness(cycle.id, detail.assignedUserIds)
    : {};
  res.json(GetAssessmentResponse.parse({ ...detail, ...readiness }));
});

// PATCH /assessments/:id
router.patch("/assessments/:id", requireAuth, questionRoute(async (req: any, res): Promise<void> => {
  const params = UpdateAssessmentParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser || (currentUser.role !== "super_admin" && currentUser.role !== "company_admin")) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const parsed = UpdateAssessmentBody.strict().safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const outcome = await db.transaction(async tx => {
  const [record] = await tx.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.id, params.data.id)).for("update");
  const existingCycle = await authorizeQuestions(tx, record, currentUser, true);
  const updates: any = {};
  if (parsed.data.name != null) updates.name = parsed.data.name;
  if (parsed.data.description !== undefined) updates.description = parsed.data.description;
  if (parsed.data.status != null) updates.status = parsed.data.status;
  if (parsed.data.startDate !== undefined) updates.startDate = parsed.data.startDate ? new Date(parsed.data.startDate) : null;
  if (parsed.data.endDate !== undefined) updates.endDate = parsed.data.endDate ? new Date(parsed.data.endDate) : null;
  if (updates.status && updates.status !== existingCycle.status) {
    checkQuestionsVersion(existingCycle, parsed.data.expectedQuestionsVersion);
    if (existingCycle.status === "completed") throw new QuestionError(409, "Completed assessments are locked; create a revised assessment");
    const questions = (await loadAssessmentQuestions(tx, existingCycle.id)).filter(q => q.isIncluded);
    if (updates.status === "active" || updates.status === "completed") {
      if (!questions.length) throw new QuestionError(400, "Include at least one question before activation or completion");
      updates.questionsLockedAt = existingCycle.questionsLockedAt ?? new Date();
    }
    if (updates.status === "draft") {
      if (currentUser.role !== "super_admin" || await hasQuestionResponses(tx, existingCycle.id)) throw new QuestionError(409, "Only an unanswered assessment can return to draft");
      updates.questionsLockedAt = null;
      updates.questionsVersion = existingCycle.questionsVersion + 1;
    }
    if (updates.status === "completed") {
      if (existingCycle.status !== "active") throw new QuestionError(400, "Activate the assessment before completion");
      const missingSections = await getMissingScoreSections(existingCycle, currentUser, tx);
      if (missingSections.length) return { missingSections };
      // The cycle is locked above. Metadata edits and idempotent retries must
      // never change the point at which this result became final.
      updates.completedAt = sql`transaction_timestamp()`;
    }
  }
  const [cycle] = await tx.update(assessmentCyclesTable).set(updates).where(eq(assessmentCyclesTable.id, params.data.id)).returning();
  if (updates.status != null && existingCycle.status !== cycle.status) {
    await recordAuditEvent(req, {
      currentUser,
      eventType: "assessment.status_changed",
      companyId: cycle.companyId,
      targetType: "assessment",
      targetId: cycle.id,
      metadata: {
        previousStatus: existingCycle.status,
        nextStatus: cycle.status,
        previousVersion: existingCycle.questionsVersion,
        nextVersion: cycle.questionsVersion,
      },
    }, tx);
  }
  return { cycle };
  });
  if (outcome.missingSections) { res.status(400).json({ error: "Assessment cannot be completed while required scores are missing.", missingSections: outcome.missingSections }); return; }
  res.json(GetAssessmentResponse.parse(await buildAssessmentCycle(outcome.cycle, currentUser)));
}));

// POST /assessments/:id/assign
router.post("/assessments/:id/assign", requireAuth, questionRoute(async (req: any, res): Promise<void> => {
  const params = AssignAssessmentParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser || (currentUser.role !== "super_admin" && currentUser.role !== "company_admin")) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const parsed = AssignAssessmentBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const result = await db.transaction(async tx => {
    const [record] = await tx.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.id, params.data.id)).for("update");
    const cycle = await authorizeQuestions(tx, record, currentUser);
    if (cycle.status === "completed") throw new QuestionError(409, "Completed assessment participants cannot be changed");

    const existing = await tx.select().from(assessmentAssigneesTable).where(eq(assessmentAssigneesTable.assessmentId, cycle.id));
    const existingIds = new Set(existing.map(a => a.userId));
    const requested = new Set(parsed.data.userIds);
    if (requested.size !== parsed.data.userIds.length) throw new QuestionError(400, "Duplicate participant IDs");
    const added = [...requested].filter(id => !existingIds.has(id));
    const omitted = existing.filter(a => !requested.has(a.userId));

    // Retained rows need no revalidation. Only scoring can enrol a global user.
    const changedIds = [...added, ...omitted.map(a => a.userId)];
    const byId = await lockActiveScope(tx, cycle.companyId, currentUser, changedIds);
    for (const id of added) {
      const user = byId.get(id);
      if (!user?.isActive || user.companyId !== cycle.companyId || user.role === "super_admin") {
        throw new QuestionError(400, "Assignees must be active and belong to the assessment company");
      }
    }

    const removed = omitted.filter(a => byId.get(a.userId)?.role !== "super_admin");
    if (removed.length) {
      const [answer] = await tx.select({ id: scoresTable.id }).from(scoresTable).where(and(
        eq(scoresTable.assessmentId, cycle.id),
        inArray(scoresTable.userId, removed.map(a => a.userId)),
      )).limit(1);
      if (answer || removed.some(a => a.completedAt != null)) {
        throw new QuestionError(409, "Participants with saved answers cannot be removed");
      }
      await tx.delete(assessmentAssigneesTable).where(inArray(assessmentAssigneesTable.id, removed.map(a => a.id)));
    }
    if (added.length) await tx.insert(assessmentAssigneesTable).values(added.map(userId => ({ assessmentId: cycle.id, userId })));
    return buildAssessmentCycle(cycle, currentUser, tx);
  });

  res.json(GetAssessmentResponse.parse(result));
}));

// GET /assessments/:id/results
router.get("/assessments/:id/results", requireAuth, questionRoute(async (req: any, res): Promise<void> => {
  const params = GetAssessmentResultsParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const [cycle] = await db.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.id, params.data.id));
  if (!cycle) { res.status(404).json({ error: "Assessment not found" }); return; }
  if (currentUser.role !== "super_admin" && currentUser.companyId !== cycle.companyId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  await authorizeQuestions(db, cycle, currentUser);
  const assignees = await visibleAssignments(cycle, currentUser);
  const allDomains = await db.select().from(domainsTable).orderBy(domainsTable.orderIndex);
  const { questions, domainByQuestionId } = await questionScoreContext(cycle.id);
  const allScores = await db.select({
    userId: scoresTable.userId, assessmentQuestionId: scoresTable.assessmentQuestionId, score: scoresTable.score,
  }).from(scoresTable).where(scoreScope(cycle));

  const userIds = [...new Set(assignees.map((a: any) => a.userId))];
  const usersInAssessment = userIds.length > 0
    ? await db.select().from(usersTable).where(inArray(usersTable.id, userIds))
    : [];
  function domainsForUser(userId: number) {
    const domainScoreMap: Record<number, number[]> = {};
    for (const answer of allScores) {
      if (answer.userId !== userId) continue;
      const domainId = domainByQuestionId[answer.assessmentQuestionId];
      if (domainId != null) (domainScoreMap[domainId] ??= []).push(answer.score);
    }
    return domainAverages(domainScoreMap);
  }

  function domainAverages(domainScoreMap: Record<number, number[]>) {
    const domainScores = allDomains.map(d => {
      const scores = domainScoreMap[d.id];
      const avg = scores && scores.length > 0 ? scores.reduce((a: number, b: number) => a + b, 0) / scores.length : null;
      return {
        domainId: d.id,
        domainName: d.name,
        score: avg != null ? Math.round(avg * 100) / 100 : null,
        band: avg != null ? (avg <= 1 ? "Critical" : avg <= 2 ? "Weak" : avg <= 3 ? "Developing" : "Strong") : null,
      };
    });
    return domainScores;
  }

  const userScores = usersInAssessment.map(u => {
    const domainScores = domainsForUser(u.id);
    const validDomainScores = domainScores.filter(d => d.score != null).map(d => d.score as number);
    const overallScore = validDomainScores.length > 0 ? Math.round(validDomainScores.reduce((a, b) => a + b, 0) / validDomainScores.length * 100) / 100 : null;
    const assignee = assignees.find((a: any) => a.userId === u.id);
    return {
      userId: u.id,
      userName: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email,
      domainScores,
      overallScore,
      completedAt: assignee?.completedAt instanceof Date ? assignee.completedAt.toISOString() : assignee?.completedAt ?? null,
    };
  });

  // Partial submissions retain equal respondent weight even with different answer counts.
  function provisionalScores() {
    const byDomain: Record<number, number[]> = {};
    for (const userId of new Set(allScores.map(score => score.userId))) {
      for (const { domainId, score } of domainsForUser(userId)) {
        if (score != null) (byDomain[domainId] ??= []).push(score);
      }
    }
    return domainAverages(byDomain);
  }

  const aggregateScores = cycle.status === "completed"
    ? aggregateDomains(allDomains, domainByQuestionId, allScores)
    : provisionalScores();

  res.json(GetAssessmentResultsResponse.parse({
    assessmentId: cycle.id,
    assessmentName: cycle.name,
    userScores,
    aggregateScores,
    criterionNotes: await listVisibleNotes(cycle.companyId, [cycle.id], currentUser, questions),
    questionSet: await questionSetPayload(db, cycle),
  }));
}));

export default router;
