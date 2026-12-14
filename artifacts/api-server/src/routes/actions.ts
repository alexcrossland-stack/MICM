import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { usersTable, actionsTable, assessmentCyclesTable, type Action, type User, type QuestionDatabase } from "@workspace/db";
import { eq, and, inArray } from "drizzle-orm";
import {
  ListActionsResponse,
  CreateActionBody,
  GetActionParams,
  GetActionResponse,
  UpdateActionParams,
  UpdateActionBody,
  DeleteActionParams,
  GetActionsSummaryResponse,
  ListActionsQueryParams,
  GetActionsSummaryQueryParams,
} from "@workspace/api-zod";
import { actionScope, visibleActionLinks } from "../lib/workScope";
import { requireAuth } from "./auth";
import { activeCompanyIds, CompanyAccessError, companyWrite, lockActiveScope } from "../lib/companyAccess";
import { recordAuditEvent } from "../lib/audit";

const router: IRouter = Router();

function formatAction(a: any) {
  return {
    id: a.id,
    companyId: a.companyId,
    assessmentId: a.assessmentId,
    domainId: a.domainId,
    title: a.title,
    description: a.description,
    status: a.status,
    priority: a.priority,
    assignedUserId: a.assignedUserId,
    dueDate: a.dueDate instanceof Date ? a.dueDate.toISOString() : a.dueDate,
    completedDate: a.completedDate instanceof Date ? a.completedDate.toISOString() : a.completedDate,
    createdAt: a.createdAt instanceof Date ? a.createdAt.toISOString() : a.createdAt,
    updatedAt: a.updatedAt instanceof Date ? a.updatedAt.toISOString() : a.updatedAt,
  };
}

function canReadCompany(currentUser: any, companyId: number) {
  return currentUser.role === "super_admin" || currentUser.companyId === companyId;
}

async function visibleActions(actor: User, actions: Action[], store: QuestionDatabase = db) {
  return (await visibleActionLinks(actor, actions, store)).map(formatAction);
}

async function validateActionCompanyReferences(companyId: number, input: { assessmentId?: number | null; assignedUserId?: number | null }) {
  if (input.assessmentId != null) {
    const [assessment] = await db.select().from(assessmentCyclesTable).where(eq(assessmentCyclesTable.id, input.assessmentId));
    if (!assessment || assessment.companyId !== companyId) {
      return "Assessment must belong to the action company";
    }
  }

  if (input.assignedUserId != null) {
    const [assignedUser] = await db.select().from(usersTable).where(eq(usersTable.id, input.assignedUserId));
    if (!assignedUser || assignedUser.companyId !== companyId || !assignedUser.isActive) {
      return "Assigned user must be an active user in the action company";
    }
  }

  return null;
}

// GET /actions/summary
router.get("/actions/summary", requireAuth, async (req: any, res): Promise<void> => {
  const queryParams = GetActionsSummaryQueryParams.safeParse(req.query);
  if (!queryParams.success) { res.status(400).json({ error: queryParams.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const companyId = queryParams.data.companyId;
  if (!canReadCompany(currentUser, companyId)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const actions = await db.select().from(actionsTable).where(actionScope(currentUser, companyId));

  const summary = {
    companyId,
    notStarted: actions.filter(a => a.status === "not_started").length,
    inProgress: actions.filter(a => a.status === "in_progress").length,
    completed: actions.filter(a => a.status === "completed").length,
    onHold: actions.filter(a => a.status === "on_hold").length,
    total: actions.length,
  };

  res.json(GetActionsSummaryResponse.parse(summary));
});

// GET /actions
router.get("/actions", requireAuth, async (req: any, res): Promise<void> => {
  const queryParams = ListActionsQueryParams.safeParse(req.query);
  if (!queryParams.success) { res.status(400).json({ error: queryParams.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const { companyId, assignedUserId, assessmentId, status } = queryParams.data;
  const actions = await db.select().from(actionsTable).where(and(
    actionScope(currentUser, companyId),
    currentUser.role === "super_admin" && companyId == null
      ? inArray(actionsTable.companyId, activeCompanyIds()) : undefined,
    assignedUserId != null ? eq(actionsTable.assignedUserId, assignedUserId) : undefined,
    assessmentId != null ? eq(actionsTable.assessmentId, assessmentId) : undefined,
    status != null ? eq(actionsTable.status, status) : undefined,
  ));
  const visible = await visibleActionLinks(currentUser, actions);
  res.json(ListActionsResponse.parse(visible.filter(a =>
    (assessmentId == null || a.assessmentId === assessmentId) &&
    (assignedUserId == null || a.assignedUserId === assignedUserId),
  ).map(formatAction)));
});

// POST /actions
router.post("/actions", requireAuth, async (req: any, res): Promise<void> => {
  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser || (currentUser.role !== "super_admin" && currentUser.role !== "company_admin")) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const parsed = CreateActionBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  if (currentUser.role === "company_admin" && currentUser.companyId !== parsed.data.companyId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const referenceError = await validateActionCompanyReferences(parsed.data.companyId, {
    assessmentId: parsed.data.assessmentId,
    assignedUserId: parsed.data.assignedUserId,
  });
  if (referenceError) {
    res.status(400).json({ error: referenceError });
    return;
  }

  await companyWrite(req, res, async tx => {
    await lockActiveScope(tx, parsed.data.companyId, currentUser);
    const [action] = await tx.insert(actionsTable).values({
      companyId: parsed.data.companyId,
      assessmentId: parsed.data.assessmentId,
      domainId: parsed.data.domainId,
      title: parsed.data.title,
      description: parsed.data.description,
      priority: parsed.data.priority,
      assignedUserId: parsed.data.assignedUserId,
      dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate) : undefined,
    }).returning();

    await recordAuditEvent(req, {
      currentUser,
      eventType: "action.created",
      companyId: action.companyId,
      targetType: "action",
      targetId: action.id,
      metadata: {
        assessmentId: action.assessmentId,
        domainId: action.domainId,
        priority: action.priority,
        assignedUserId: action.assignedUserId ?? null,
        hasDueDate: Boolean(action.dueDate),
      },
    }, tx);
    return GetActionResponse.parse(formatAction(action));
  }, 201);
});

// GET /actions/:id
router.get("/actions/:id", requireAuth, async (req: any, res): Promise<void> => {
  const params = GetActionParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const [action] = await db.select().from(actionsTable).where(and(
    actionScope(currentUser), eq(actionsTable.id, params.data.id),
  ));
  if (!action) {
    if (currentUser.role === "company_admin") {
      const [exists] = await db.select({ id: actionsTable.id }).from(actionsTable).where(eq(actionsTable.id, params.data.id));
      if (exists) { res.status(403).json({ error: "Forbidden" }); return; }
    }
    res.status(404).json({ error: "Action not found" });
    return;
  }
  res.json(GetActionResponse.parse((await visibleActions(currentUser, [action]))[0]));
});

// PATCH /actions/:id
router.patch("/actions/:id", requireAuth, async (req: any, res): Promise<void> => {
  const params = UpdateActionParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const scope = and(actionScope(currentUser), eq(actionsTable.id, params.data.id));
  const [existingAction] = await db.select().from(actionsTable).where(scope);
  if (!existingAction) { res.status(404).json({ error: "Action not found" }); return; }
  if (currentUser.role === "company_user" && Object.keys(req.body ?? {}).some(key => key !== "status")) {
    res.status(403).json({ error: "Only status can be changed" });
    return;
  }

  const parsed = UpdateActionBody.strict().safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const status = parsed.data.status;
  if (!Object.keys(parsed.data).length || (status !== undefined &&
    (!status || !["not_started", "in_progress", "completed", "on_hold"].includes(status)))) {
    res.status(400).json({ error: "Select a valid action status" });
    return;
  }
  const updates: any = {};
  if (parsed.data.title != null) updates.title = parsed.data.title;
  if (parsed.data.description !== undefined) updates.description = parsed.data.description;
  if (parsed.data.status != null) updates.status = parsed.data.status;
  if (parsed.data.priority != null) updates.priority = parsed.data.priority;
  if (parsed.data.assignedUserId !== undefined) updates.assignedUserId = parsed.data.assignedUserId;
  if (parsed.data.dueDate !== undefined) updates.dueDate = parsed.data.dueDate ? new Date(parsed.data.dueDate) : null;
  if (parsed.data.completedDate !== undefined) updates.completedDate = parsed.data.completedDate ? new Date(parsed.data.completedDate) : null;
  if (updates.status === "completed" && parsed.data.completedDate === undefined) updates.completedDate = new Date();
  if (updates.status != null && updates.status !== "completed" && parsed.data.completedDate === undefined) updates.completedDate = null;

  const referenceError = await validateActionCompanyReferences(existingAction.companyId, {
    assignedUserId: Object.prototype.hasOwnProperty.call(updates, "assignedUserId") ? updates.assignedUserId : existingAction.assignedUserId,
  });
  if (referenceError) {
    res.status(400).json({ error: referenceError });
    return;
  }

  const previousStatus = existingAction.status;
  const previousPriority = existingAction.priority;
  await companyWrite(req, res, async tx => {
    await lockActiveScope(tx, existingAction.companyId, currentUser);
    const [action] = await tx.update(actionsTable).set(updates).where(scope).returning();
    if (!action) throw new CompanyAccessError(404, "Action not found");
    await recordAuditEvent(req, {
      currentUser,
      eventType: "action.updated",
      companyId: action.companyId,
      targetType: "action",
      targetId: action.id,
      metadata: {
        changedFields: Object.keys(updates),
        previousStatus,
        nextStatus: action.status,
        previousPriority,
        nextPriority: action.priority,
      },
    }, tx);
    return GetActionResponse.parse((await visibleActions(currentUser, [action], tx))[0]);
  });
});

// DELETE /actions/:id
router.delete("/actions/:id", requireAuth, async (req: any, res): Promise<void> => {
  const params = DeleteActionParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  if (!currentUser || (currentUser.role !== "super_admin" && currentUser.role !== "company_admin")) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const [existingAction] = await db.select().from(actionsTable).where(eq(actionsTable.id, params.data.id));
  if (!existingAction) { res.status(404).json({ error: "Action not found" }); return; }
  if (currentUser.role === "company_admin" && currentUser.companyId !== existingAction.companyId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  await companyWrite(req, res, async tx => {
    await lockActiveScope(tx, existingAction.companyId, currentUser);
    await tx.delete(actionsTable).where(eq(actionsTable.id, params.data.id));
    await recordAuditEvent(req, {
      currentUser,
      eventType: "action.deleted",
      companyId: existingAction.companyId,
      targetType: "action",
      targetId: existingAction.id,
      metadata: {
        assessmentId: existingAction.assessmentId,
        domainId: existingAction.domainId,
        status: existingAction.status,
        priority: existingAction.priority,
      },
    }, tx);
  }, 204);
});

export default router;
