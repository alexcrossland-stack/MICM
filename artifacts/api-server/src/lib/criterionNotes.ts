import { criterionNotesTable, db, usersTable, type AssessmentQuestion, type User } from "@workspace/db";
import { and, eq, inArray, isNull, or } from "drizzle-orm";

export async function listVisibleNotes(
  companyId: number, cycleIds: number[], actor: User, questions: AssessmentQuestion[],
  criterionId?: number | null, questionId?: number,
) {
  // Evidence is shared within the cycle, including notes by unassigned company admins.
  const local = eq(usersTable.companyId, companyId);
  const authorScope = actor.role === "super_admin"
    ? or(local, and(eq(usersTable.role, "super_admin"), isNull(usersTable.companyId)))
    : local;
  const notes = await db.select().from(criterionNotesTable).where(and(
    eq(criterionNotesTable.companyId, companyId),
    inArray(criterionNotesTable.assessmentId, cycleIds),
    criterionId != null ? eq(criterionNotesTable.criterionId, criterionId) : undefined,
    questionId != null ? eq(criterionNotesTable.assessmentQuestionId, questionId) : undefined,
    inArray(criterionNotesTable.authorUserId, db.select({ id: usersTable.id }).from(usersTable).where(authorScope)),
  ));
  const authors = await db.select().from(usersTable).where(and(
    authorScope, inArray(usersTable.id, notes.map(note => note.authorUserId)),
  ));
  const byId = new Map(authors.map(author => [author.id, author]));
  return notes.map(note => formatCriterionNote(note, byId.get(note.authorUserId), questions.find(q => q.id === note.assessmentQuestionId)));
}

export function formatCriterionNote(note: any, author?: any, question?: { name: string; domainName: string; categoryName: string }) {
  return {
    id: note.id,
    companyId: note.companyId,
    assessmentId: note.assessmentId,
    criterionId: note.criterionId,
    assessmentQuestionId: note.assessmentQuestionId,
    questionName: question?.name,
    domainName: question?.domainName,
    categoryName: question?.categoryName,
    authorUserId: note.authorUserId,
    authorName: author ? formatAuthorName(author) : "Unknown user",
    note: note.note,
    createdAt: note.createdAt instanceof Date ? note.createdAt : new Date(note.createdAt),
    updatedAt: note.updatedAt instanceof Date ? note.updatedAt : new Date(note.updatedAt),
  };
}

export function formatAuthorName(author: any) {
  return [author.firstName, author.lastName].filter(Boolean).join(" ") || author.email;
}
