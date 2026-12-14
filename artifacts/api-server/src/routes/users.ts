import { Router, type IRouter } from "express";
import {
  actionsTable, assessmentAssigneesTable, assessmentCyclesTable, companiesTable,
  criterionNotesTable, db, scoresTable, usersTable, type User,
} from "@workspace/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { normalizeEmail, validDestination } from "../lib/invitationPolicy";
import {
  ListUsersResponse,
  ListUsersQueryParams,
  ListCompanyUsersResponse,
  GetUserResponse,
  UpdateUserBody,
  GetUserParams,
  UpdateUserParams,
  ListCompanyUsersParams,
} from "@workspace/api-zod";
import { requireAuth } from "./auth";
import { currentUsers } from "../lib/companyAccess";
import { recordAuditEvent } from "../lib/audit";

const router: IRouter = Router();

function formatUser(u: any) {
  return {
    id: u.id,
    clerkUserId: u.clerkUserId,
    email: u.email,
    firstName: u.firstName,
    lastName: u.lastName,
    role: u.role,
    companyId: u.companyId,
    isActive: u.isActive,
    createdAt: u.createdAt instanceof Date ? u.createdAt.toISOString() : u.createdAt,
  };
}

async function getCurrentUser(req: any) {
  const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, req.clerkUserId));
  return currentUser;
}

type MembershipTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function sameMembership(before: User, current: User | undefined): current is User {
  return current !== undefined && current.id === before.id && current.clerkUserId === before.clerkUserId &&
    current.role === before.role && current.companyId === before.companyId &&
    current.isActive === before.isActive && current.email === before.email;
}

async function transferBlockReason(tx: MembershipTx, userId: number) {
  // Results depend on current membership. Check authorship even without an assignment.
  const [score] = await tx.select({ id: scoresTable.id }).from(scoresTable)
    .where(eq(scoresTable.userId, userId)).limit(1);
  const [note] = await tx.select({ id: criterionNotesTable.id }).from(criterionNotesTable)
    .where(eq(criterionNotesTable.authorUserId, userId)).limit(1);
  const [assignment] = await tx.select({ id: assessmentAssigneesTable.id }).from(assessmentAssigneesTable)
    .where(and(
      eq(assessmentAssigneesTable.userId, userId),
      inArray(assessmentAssigneesTable.assessmentId, tx.select({ id: assessmentCyclesTable.id })
        .from(assessmentCyclesTable).where(inArray(assessmentCyclesTable.status, ["draft", "active"]))),
    )).limit(1);
  if (score || note || assignment) {
    return "This account has an open assessment assignment, scores or authored notes. Retain the account and its history. Use a separate membership for the new role or company.";
  }

  const [action] = await tx.select({ id: actionsTable.id }).from(actionsTable).where(and(
    eq(actionsTable.assignedUserId, userId), sql`${actionsTable.status} != 'completed'`,
  )).limit(1);
  return action ? "Complete or hand over outstanding actions before moving this account" : null;
}

async function uniqueMapping(tx: MembershipTx, email: string) {
  const matches = await tx.select({ id: usersTable.id }).from(usersTable)
    .where(sql`lower(btrim(${usersTable.email})) = ${normalizeEmail(email)}`).limit(2);
  return matches.length === 1;
}

// GET /users
router.get("/users", requireAuth, async (req: any, res): Promise<void> => {
  const queryParams = ListUsersQueryParams.safeParse(req.query);
  if (!queryParams.success) { res.status(400).json({ error: queryParams.error.message }); return; }

  const currentUser = await getCurrentUser(req);
  if (!currentUser || (currentUser.role !== "super_admin" && currentUser.role !== "company_admin")) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const filters = [];
  if (currentUser.role === "company_admin") {
    if (!currentUser.companyId) { res.status(403).json({ error: "Forbidden" }); return; }
    filters.push(eq(usersTable.companyId, currentUser.companyId));
  } else if (queryParams.data.companyId != null) {
    filters.push(eq(usersTable.companyId, queryParams.data.companyId));
  } else {
    filters.push(currentUsers());
  }
  if (queryParams.data.role != null) filters.push(eq(usersTable.role, queryParams.data.role));
  if (queryParams.data.isActive != null) filters.push(eq(usersTable.isActive, queryParams.data.isActive));

  const users = filters.length > 0
    ? await db.select().from(usersTable).where(and(...filters)).orderBy(usersTable.email)
    : await db.select().from(usersTable).orderBy(usersTable.email);

  res.json(ListUsersResponse.parse(users.map(formatUser)));
});

// GET /companies/:id/users
router.get("/companies/:id/users", requireAuth, async (req: any, res): Promise<void> => {
  const params = ListCompanyUsersParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const currentUser = await getCurrentUser(req);
  if (!currentUser || currentUser.role === "company_user" || (currentUser.role !== "super_admin" && currentUser.companyId !== params.data.id)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const users = await db.select().from(usersTable).where(eq(usersTable.companyId, params.data.id)).orderBy(usersTable.email);
  res.json(ListCompanyUsersResponse.parse(users.map(formatUser)));
});

// GET /users/:id
router.get("/users/:id", requireAuth, async (req: any, res): Promise<void> => {
  const params = GetUserParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const currentUser = await getCurrentUser(req);
  if (!currentUser) { res.status(401).json({ error: "Unauthorized" }); return; }

  const [user] = await db.select().from(usersTable).where(and(
    eq(usersTable.id, params.data.id),
    currentUser.role === "super_admin" ? undefined :
      currentUser.role === "company_admin" && currentUser.companyId != null
        ? eq(usersTable.companyId, currentUser.companyId)
        : eq(usersTable.id, currentUser.id),
  ));
  if (!user) { res.status(404).json({ error: "User not found" }); return; }

  res.json(GetUserResponse.parse(formatUser(user)));
});

// PATCH /users/:id
router.patch("/users/:id", requireAuth, async (req: any, res): Promise<void> => {
  const params = UpdateUserParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const parsed = UpdateUserBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const data = parsed.data;

  const result = await db.transaction(async tx => {
    // Separate statement: at READ COMMITTED, waiters see the winning edit on reload.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(20261214, 2)`);
    const [actorPreview] = await tx.select().from(usersTable)
      .where(eq(usersTable.clerkUserId, req.clerkUserId));
    if (!actorPreview?.isActive || !validDestination(actorPreview.role, actorPreview.companyId)) {
      return { status: 403, error: "Forbidden" };
    }
    const global = actorPreview.role === "super_admin";
    const self = actorPreview.id === params.data.id;
    if (!global && (data.role != null || data.companyId !== undefined ||
        (actorPreview.role !== "company_admin" && (!self || data.isActive != null)))) {
      return { status: 403, error: "Forbidden" };
    }
    if (self && data.isActive === false) return { status: 409, error: "You cannot deactivate your own account" };

    const byId = eq(usersTable.id, params.data.id);
    const scope = global ? undefined : and(
      eq(usersTable.companyId, actorPreview.companyId!), inArray(usersTable.role, ["company_admin", "company_user"]),
    );
    const [targetPreview] = await tx.select().from(usersTable).where(and(byId, scope));
    if (!targetPreview) return { status: 404, error: "User not found" };

    const role = data.role ?? targetPreview.role;
    const companyId = data.companyId === undefined ? targetPreview.companyId : data.companyId;
    if (!validDestination(role, companyId) || (companyId !== null && !Number.isSafeInteger(companyId))) {
      return { status: 400, error: "Super Admins must be global and company roles require a company" };
    }

    // Match archive and invitation ordering: companies by ID first, then memberships.
    const companyIds = [...new Set([actorPreview.companyId, targetPreview.companyId, companyId]
      .filter(id => id !== null))];
    if (companyIds.length) {
      const companies = await tx.select().from(companiesTable).where(inArray(companiesTable.id, companyIds))
        .orderBy(companiesTable.id).for("share");
      if (companies.length !== companyIds.length) return { status: 404, error: "Company not found" };
      if (companies.some(c => !c.isActive)) return { status: 409, error: "Company is inactive" };
    }
    const members = await tx.select().from(usersTable)
      .where(and(inArray(usersTable.id, [actorPreview.id, targetPreview.id]), scope))
      .orderBy(usersTable.id).for("update");
    const actor = members.find(user => user.id === actorPreview.id);
    const target = members.find(user => user.id === targetPreview.id);
    if (!sameMembership(actorPreview, actor) || !sameMembership(targetPreview, target)) {
      return { status: 409, error: "Membership changed. Refresh and try again." };
    }
    const isActive = data.isActive ?? target.isActive;
    if (!await uniqueMapping(tx, actor.email) || (!self && !await uniqueMapping(tx, target.email))) {
      return { status: 409, error: "Ambiguous account mapping. Contact support." };
    }
    if (target.role === "super_admin" && target.isActive && (role !== "super_admin" || !isActive)) {
      const admins = await tx.select().from(usersTable).where(and(
        eq(usersTable.role, "super_admin"), eq(usersTable.isActive, true),
      ));
      let hasBackup = false;
      for (const admin of admins) {
        if (admin.id === target.id || admin.companyId !== null) continue;
        if (admin.id === actor.id || await uniqueMapping(tx, admin.email)) {
          hasBackup = true;
          break;
        }
      }
      if (!hasBackup) {
        return { status: 409, error: "Cannot remove the final active Super Admin" };
      }
    }
    if (target.companyId !== companyId) {
      const error = await transferBlockReason(tx, target.id);
      if (error) return { status: 409, error };
    }

    const [user] = await tx.update(usersTable).set({
      firstName: data.firstName, lastName: data.lastName, role, companyId, isActive,
    }).where(byId).returning();
    const audit = (eventType: string, metadata: Record<string, unknown>) => recordAuditEvent(req, {
      currentUser: actor, eventType, companyId: companyId ?? target.companyId,
      targetType: "user", targetId: user.id, metadata,
    }, tx);
    if (role !== target.role) {
      await audit("user.role_changed", { previousRole: target.role, nextRole: role });
    }
    if (companyId !== target.companyId) {
      await audit("user.company_changed", { previousCompanyId: target.companyId, nextCompanyId: companyId });
    }
    if (isActive !== target.isActive) {
      await audit(isActive ? "user.activated" : "user.deactivated", {
        previousIsActive: target.isActive, nextIsActive: isActive,
      });
    }
    return { user: GetUserResponse.parse(formatUser(user)) };
  }, { isolationLevel: "read committed" });

  if (result.error) { res.status(result.status).json({ error: result.error }); return; }
  res.json(result.user);
});

export default router;
