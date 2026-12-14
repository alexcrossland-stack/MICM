import { createHash } from "node:crypto";
import { clerkClient } from "@clerk/express";
import { companiesTable, usersTable, type db, type User } from "@workspace/db";
import { eq } from "drizzle-orm";

export type InvitationTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class InvitationError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function digestToken(token: string) {
  return "v1:" + createHash("sha256").update(token).digest("hex");
}

export async function verifyRecipient(clerkUserId: string, email: string) {
  let verified: boolean;
  try {
    const identity = await clerkClient.users.getUser(clerkUserId);
    if (identity?.id !== clerkUserId || !Array.isArray(identity.emailAddresses)) {
      throw new Error("Missing identity");
    }
    verified = identity.emailAddresses.some(address =>
      address.verification?.status === "verified" && normalizeEmail(address.emailAddress) === email);
  } catch {
    throw new InvitationError(503, "Unable to verify identity");
  }
  if (!verified) throw new InvitationError(403, "A matching verified email is required");
}

export function requireManager(user: User | undefined): asserts user is User {
  if (!user?.isActive || !(user.role === "super_admin" ||
      (user.role === "company_admin" && user.companyId != null))) {
    throw new InvitationError(403, "Forbidden");
  }
}

// Match archive ordering: company, authorised manager, then invitation.
// Shared locks prevent deactivation or role changes until the transaction ends.
export async function lockScope(tx: InvitationTx, companyId: number | null, managerId: number | null) {
  if (companyId != null) {
    const [company] = await tx.select().from(companiesTable).where(eq(companiesTable.id, companyId)).for("share");
    if (!company) throw new InvitationError(404, "Company not found");
    if (!company.isActive) throw new InvitationError(409, "Company is inactive");
  }
  if (managerId == null) throw new InvitationError(403, "Forbidden");
  const [manager] = await tx.select().from(usersTable).where(eq(usersTable.id, managerId)).for("share");
  requireManager(manager);
  if (manager.role !== "super_admin" && manager.companyId !== companyId) {
    throw new InvitationError(403, "Forbidden");
  }
  return manager;
}

export function validDestination(role: string, companyId: number | null) {
  return role === "super_admin"
    ? companyId === null
    : (role === "company_admin" || role === "company_user") && companyId !== null;
}
