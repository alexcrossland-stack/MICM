import { Router, type IRouter } from "express";
import { db, loadAssessmentQuestions } from "@workspace/db";
import { usersTable, assessmentCyclesTable, criterionNotesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import {
  CreateCriterionNoteBody,
  ListCriterionNotesQueryParams,
  ListCriterionNotesResponse,
} from "@workspace/api-zod";
import { formatCriterionNote, listVisibleNotes } from "../lib/criterionNotes";
import { requireAuth } from "./auth";
import { recordAuditEvent } from "../lib/audit";
import { authorizeQuestions, checkQuestionsVersion, questionRoute, resolveQuestion } from "../lib/assessmentQuestions";

const router: IRouter = Router();

async function getCurrentUser(req: any) {
  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  return currentUser;
}

// GET /assessment-criterion-notes
router.get("/assessment-criterion-notes", requireAuth, questionRoute(async (req: any, res): Promise<void> => {
  const query = ListCriterionNotesQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: query.error.message }); return; }

  const currentUser = await getCurrentUser(req);
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const [record] = await db.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.id, query.data.assessmentId));
  const cycle = await authorizeQuestions(db, record, currentUser);
  const questions = await loadAssessmentQuestions(db, cycle.id);
  const result = await listVisibleNotes(cycle.companyId, [cycle.id], currentUser, questions, query.data.criterionId, query.data.assessmentQuestionId);
  res.json(ListCriterionNotesResponse.parse(result));
}));

// POST /assessment-criterion-notes
router.post("/assessment-criterion-notes", requireAuth, questionRoute(async (req: any, res): Promise<void> => {
  const currentUser = await getCurrentUser(req);
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const parsed = CreateCriterionNoteBody.strict().safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const note = parsed.data.note.trim();
  if (note.length === 0) { res.status(400).json({ error: "Note is required" }); return; }

  const result = await db.transaction(async tx => {
  const [record] = await tx.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.id, parsed.data.assessmentId)).for("update");
  const cycle = await authorizeQuestions(tx, record, currentUser, true);
  checkQuestionsVersion(cycle, parsed.data.questionsVersion);
  const question = resolveQuestion(await loadAssessmentQuestions(tx, cycle.id), parsed.data);
  const [saved] = await tx.insert(criterionNotesTable).values({
    companyId: cycle.companyId,
    assessmentId: parsed.data.assessmentId,
    criterionId: question.sourceCriterionId,
    assessmentQuestionId: question.id,
    authorUserId: currentUser.id,
    note,
  }).returning();

  await recordAuditEvent(req, {
    currentUser,
    eventType: "criterion_note.created",
    companyId: cycle.companyId,
    targetType: "criterion_note",
    targetId: saved.id,
    metadata: {
      assessmentId: saved.assessmentId,
      criterionId: saved.criterionId,
      authorUserId: saved.authorUserId,
    },
  }, tx);
  if (!cycle.questionsLockedAt) await tx.update(assessmentCyclesTable).set({ questionsLockedAt: new Date() }).where(eq(assessmentCyclesTable.id, cycle.id));
  return formatCriterionNote(saved, currentUser, question);
  });
  res.status(201).json(ListCriterionNotesResponse.parse([result])[0]);
}));

export default router;
