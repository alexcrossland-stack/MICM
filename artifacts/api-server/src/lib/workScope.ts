import {
  db, actionsTable, assessmentAssigneesTable, assessmentCyclesTable,
  scoresTable, usersTable, type Action, type AssessmentCycle, type QuestionDatabase, type User,
} from "@workspace/db";
import { and, eq, inArray, isNull, or } from "drizzle-orm";

// Callers pass the current database user, never role or company claims from the client.
export function cycleScope(actor: User, selectedCompanyId?: number | null) {
  const companyId = actor.role === "super_admin" ? selectedCompanyId : actor.companyId;
  if (companyId == null && actor.role !== "super_admin") return inArray(assessmentCyclesTable.id, []);
  return and(
    companyId != null ? eq(assessmentCyclesTable.companyId, companyId) : undefined,
    actor.role === "company_user" ? inArray(assessmentCyclesTable.id,
      db.select({ id: assessmentAssigneesTable.assessmentId }).from(assessmentAssigneesTable)
        .where(eq(assessmentAssigneesTable.userId, actor.id)),
    ) : undefined,
  );
}

export function actionScope(actor: User, selectedCompanyId?: number | null) {
  const companyId = actor.role === "super_admin" ? selectedCompanyId : actor.companyId;
  if (companyId == null && actor.role !== "super_admin") return inArray(actionsTable.id, []);
  return and(
    companyId != null ? eq(actionsTable.companyId, companyId) : undefined,
    actor.role === "company_user" ? eq(actionsTable.assignedUserId, actor.id) : undefined,
  );
}

// An action assignment does not confer access to its linked assessment.
export async function visibleActionLinks(actor: User, actions: Action[], store: QuestionDatabase = db) {
  if (!actions.length || actor.role === "super_admin") return actions;
  if (actor.companyId == null) return [];
  const cycleIds = actions.flatMap(a => a.assessmentId == null ? [] : [a.assessmentId]);
  const userIds = actions.flatMap(a => a.assignedUserId == null ? [] : [a.assignedUserId]);
  const cycles = await store.select({ id: assessmentCyclesTable.id }).from(assessmentCyclesTable)
    .where(and(cycleScope(actor), inArray(assessmentCyclesTable.id, cycleIds)));
  const assignees = await store.select({ id: usersTable.id }).from(usersTable)
    .where(and(eq(usersTable.companyId, actor.companyId), inArray(usersTable.id, userIds)));
  const visibleCycles = new Set(cycles.map(c => c.id));
  const visibleUsers = new Set(assignees.map(u => u.id));
  return actions.map(action => ({
    ...action,
    assessmentId: action.assessmentId != null && visibleCycles.has(action.assessmentId) ? action.assessmentId : null,
    assignedUserId: action.assignedUserId != null && visibleUsers.has(action.assignedUserId) ? action.assignedUserId : null,
  }));
}

// An assignment can outlive membership. Global scorers contribute to the
// aggregate, but their identities are not part of a tenant's directory.
export function participantIds(cycle: AssessmentCycle, viewer?: User) {
  const local = eq(usersTable.companyId, cycle.companyId);
  return db.select({ id: usersTable.id }).from(usersTable).where(and(
    viewer && viewer.role !== "super_admin" ? local :
      or(local, and(eq(usersTable.role, "super_admin"), isNull(usersTable.companyId))),
    viewer?.role === "company_user" ? eq(usersTable.id, viewer.id) : undefined,
    inArray(usersTable.id, db.select({ id: assessmentAssigneesTable.userId })
      .from(assessmentAssigneesTable).where(eq(assessmentAssigneesTable.assessmentId, cycle.id))),
  ));
}

export function scoreScope(cycle: AssessmentCycle, viewer?: User) {
  return and(eq(scoresTable.assessmentId, cycle.id), inArray(scoresTable.userId, participantIds(cycle, viewer)));
}

export function visibleAssignments(cycle: AssessmentCycle, viewer: User, store: QuestionDatabase = db) {
  return store.select().from(assessmentAssigneesTable).where(and(
    eq(assessmentAssigneesTable.assessmentId, cycle.id),
    inArray(assessmentAssigneesTable.userId, participantIds(cycle, viewer)),
  ));
}
