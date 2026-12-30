import { randomBytes } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { db, companiesTable, invitationsTable as invitations, usersTable, type Invitation } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import {
  ListInvitationsResponse, ListInvitationsQueryParams, ListInvitationsResponseItem,
  CreateInvitationBody, AcceptInvitationBody, AcceptInvitationResponse,
  CancelInvitationParams, CancelInvitationResponse,
} from "@workspace/api-zod";
import { requireAuth } from "./auth";
import { recordAuditEvent } from "../lib/audit";
import {
  digestToken, InvitationError, type InvitationTx, lockScope, normalizeEmail,
  requireManager, validDestination, verifyRecipient,
} from "../lib/invitationPolicy";

const router: IRouter = Router();
const pending = and(eq(invitations.status, "pending"), sql`${invitations.expiresAt} > clock_timestamp()`);

function summary(inv: Invitation) {
  return ListInvitationsResponseItem.parse({
    id: inv.id, email: inv.email, role: inv.role, companyId: inv.companyId, status: inv.status,
    createdAt: inv.createdAt.toISOString(), expiresAt: inv.expiresAt.toISOString(),
  });
}

function endpoint(handle: (req: Request, clerkUserId: string) => Promise<unknown>, status = 200) {
  return async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    try {
      const result = await handle(req, (req as Request & { clerkUserId: string }).clerkUserId);
      res.status(status).json(result);
    } catch (error) {
      if (error instanceof InvitationError) {
        res.status(error.status).json({ error: error.message });
      } else {
        // Driver errors can contain query parameters. Never log or return them.
        req.log?.error("Invitation operation failed");
        res.status(500).json({ error: "Invitation operation failed" });
      }
    }
  };
}

async function currentManager(clerkUserId: string) {
  const [actor] = await db.select().from(usersTable).where(eq(usersTable.clerkUserId, clerkUserId));
  requireManager(actor);
  return actor;
}

function checkId(id: number | null | undefined) {
  if (id != null && (!Number.isInteger(id) || id < 1 || id > 2147483647)) {
    throw new InvitationError(400, "Invalid identifier");
  }
}

// Issuance and acceptance share the same lock order: scope, normalized address, invitation.
async function lockRecipient(tx: InvitationTx, email: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${email}, 0))`);
}

async function checkRecipient(tx: InvitationTx, email: string) {
  const [member] = await tx.select({ id: usersTable.id }).from(usersTable)
    .where(sql`lower(btrim(${usersTable.email})) = ${email}`).limit(1);
  if (member) throw new InvitationError(409, "Recipient unavailable");
}

router.get("/invitations", requireAuth, endpoint(async (req, clerkUserId) => {
  const actor = await currentManager(clerkUserId);
  const parsed = ListInvitationsQueryParams.safeParse(req.query);
  if (!parsed.success) throw new InvitationError(400, "Invalid query");
  const requested = parsed.data.companyId;
  checkId(requested);
  if (actor.role !== "super_admin" && requested != null && requested !== actor.companyId) {
    throw new InvitationError(404, "Company not found");
  }
  const companyId = actor.role === "super_admin" ? requested ?? null : actor.companyId;
  return db.transaction(async tx => {
    const manager = await lockScope(tx, companyId, actor.id);
    const rows = await tx.select().from(invitations)
      .where(companyId == null ? pending : and(pending, eq(invitations.companyId, companyId)));
    const active = companyId == null
      ? new Set((await tx.select({ id: companiesTable.id }).from(companiesTable)
        .where(eq(companiesTable.isActive, true))).map(c => c.id))
      : new Set([companyId]);
    return ListInvitationsResponse.parse(rows.filter(inv =>
      validDestination(inv.role, inv.companyId) &&
      (inv.companyId == null ? manager.role === "super_admin" : active.has(inv.companyId))
    ).map(summary));
  });
}));

router.post("/invitations", requireAuth, endpoint(async (req, clerkUserId) => {
  const actor = await currentManager(clerkUserId);
  const parsed = CreateInvitationBody.safeParse({
    ...req.body, email: typeof req.body?.email === "string" ? normalizeEmail(req.body.email) : null,
  });
  if (!parsed.success) throw new InvitationError(400, "Invalid invitation");
  const { email, role, companyId: requested } = parsed.data;
  checkId(requested);
  if (actor.role !== "super_admin" && (role === "super_admin" || (requested != null && requested !== actor.companyId))) {
    throw new InvitationError(403, "Forbidden");
  }
  const companyId = role === "super_admin" ? null : actor.role === "super_admin" ? requested ?? null : actor.companyId;
  if (!validDestination(role, companyId)) throw new InvitationError(400, "Company is required");
  const token = randomBytes(32).toString("hex");

  return db.transaction(async tx => {
    const manager = await lockScope(tx, companyId, actor.id);
    await lockRecipient(tx, email);
    // Read pending first: an acceptance between reads will then be visible as a member.
    const [duplicate] = await tx.select({ id: invitations.id }).from(invitations)
      .where(and(pending, sql`lower(btrim(${invitations.email})) = ${email}`)).limit(1);
    if (duplicate) throw new InvitationError(409, "Recipient unavailable");
    await checkRecipient(tx, email);
    const [inv] = await tx.insert(invitations).values({
      email, role, companyId, token: digestToken(token), status: "pending", invitedById: manager.id,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    }).returning();
    if (!inv) throw new InvitationError(409, "Invitation not created");
    await recordAuditEvent(req, {
      currentUser: manager, eventType: "invitation.created", companyId,
      targetType: "invitation", targetId: inv.id, metadata: { role, status: inv.status },
    }, tx);
    return { ...summary(inv), token };
  });
}, 201));

async function transition(tx: InvitationTx, preview: Invitation, status: "accepted" | "expired") {
  // PostgreSQL can evaluate UPDATE predicates before a lock wait. Check the clock after it.
  await tx.select({ id: invitations.id }).from(invitations).where(eq(invitations.id, preview.id)).for("update");
  const [inv] = await tx.update(invitations).set({ status })
    .where(and(eq(invitations.id, preview.id), pending)).returning();
  // The unlocked lookup only determines lock order. Abort if any binding changed.
  if (!inv || inv.companyId !== preview.companyId || inv.role !== preview.role ||
      inv.email !== preview.email || inv.invitedById !== preview.invitedById || inv.token !== preview.token) {
    throw new InvitationError(409, "Invitation unavailable");
  }
  return inv;
}

router.post("/invitations/:id/cancel", requireAuth, endpoint(async (req, clerkUserId) => {
  const actor = await currentManager(clerkUserId);
  const parsed = CancelInvitationParams.safeParse(req.params);
  if (!parsed.success) throw new InvitationError(400, "Invalid invitation id");
  const { id } = parsed.data;
  checkId(id);
  const [preview] = await db.select().from(invitations).where(actor.role === "super_admin"
    ? eq(invitations.id, id)
    : and(eq(invitations.id, id), eq(invitations.companyId, actor.companyId!)));
  if (!preview || (actor.role !== "super_admin" && !validDestination(preview.role, preview.companyId))) {
    throw new InvitationError(404, "Invitation not found");
  }
  return db.transaction(async tx => {
    const manager = await lockScope(tx, preview.companyId, actor.id);
    const inv = await transition(tx, preview, "expired");
    await recordAuditEvent(req, {
      currentUser: manager, eventType: "invitation.cancelled", companyId: inv.companyId,
      targetType: "invitation", targetId: id, metadata: { role: inv.role },
    }, tx);
    return CancelInvitationResponse.parse(summary(inv));
  });
}));

// requireAuth allows a Clerk session without a MICM membership. Never update an existing user.
router.post("/invitations/accept", requireAuth, endpoint(async (req, clerkUserId) => {
  const parsed = AcceptInvitationBody.safeParse(req.body);
  if (!parsed.success) throw new InvitationError(400, "Invalid invitation");
  const [preview] = await db.select().from(invitations)
    .where(eq(invitations.token, digestToken(parsed.data.token)));
  if (!preview) throw new InvitationError(404, "Invitation not found");
  if (preview.status !== "pending" || !validDestination(preview.role, preview.companyId)) {
    throw new InvitationError(409, "Invitation unavailable");
  }
  const email = normalizeEmail(preview.email);
  await verifyRecipient(clerkUserId, email);

  return db.transaction(async tx => {
    await lockScope(tx, preview.companyId, preview.invitedById);
    await lockRecipient(tx, email);
    const inv = await transition(tx, preview, "accepted");
    await checkRecipient(tx, email);
    const [existing] = await tx.select({ id: usersTable.id }).from(usersTable)
      .where(eq(usersTable.clerkUserId, clerkUserId));
    if (existing) throw new InvitationError(409, "Account already registered");
    const [user] = await tx.insert(usersTable).values({
      clerkUserId, email, role: inv.role, companyId: inv.companyId, isActive: true,
    }).onConflictDoNothing().returning();
    if (!user) throw new InvitationError(409, "Account already registered");
    await recordAuditEvent(req, {
      currentUser: user, eventType: "invitation.accepted", companyId: inv.companyId,
      targetType: "invitation", targetId: inv.id, metadata: { role: inv.role, createdUser: true },
    }, tx);
    return AcceptInvitationResponse.parse({ ...user, createdAt: user.createdAt.toISOString() });
  });
}));

export default router;
