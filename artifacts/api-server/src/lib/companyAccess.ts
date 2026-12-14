import type { Request, Response } from "express";
import { companiesTable, db, usersTable, type User } from "@workspace/db";
import { and, eq, inArray, isNull, or, type SQL } from "drizzle-orm";

export type CompanyTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Store = Pick<CompanyTx, "select">;

export class CompanyAccessError extends Error {
  constructor(readonly status: number, message: string, readonly code = "COMPANY_ACCESS") {
    super(message);
  }
}

export function activeCompanyIds() {
  return db.select({ id: companiesTable.id }).from(companiesTable).where(eq(companiesTable.isActive, true));
}

export function currentUsers(companyIds: number[] | ReturnType<typeof activeCompanyIds> = activeCompanyIds()) {
  return or(
    and(eq(usersTable.role, "super_admin"), isNull(usersTable.companyId)),
    inArray(usersTable.companyId, companyIds),
  );
}

// Match invitation ordering: companies first, then membership, then invitations.
// Hold shared locks until commit so a concurrent freeze cannot pass a queued save.
export async function lockCompany(tx: Store, id: number, exclusive = false) {
  const [company] = await tx.select().from(companiesTable).where(eq(companiesTable.id, id))
    .for(exclusive ? "update" : "share");
  if (!company) throw new CompanyAccessError(404, "Company not found");
  if (!exclusive && !company.isActive) {
    throw new CompanyAccessError(409, "Archived companies are read-only", "COMPANY_ARCHIVED");
  }
  return company;
}

// Lock the actor and affected users in one ordered query, as PATCH /users does.
// Locking the actor first can invert the order when a participant has a lower ID.
export async function lockMembers(tx: Store, actor: User, others?: SQL, mode: "share" | "update" = "share") {
  const members = await tx.select().from(usersTable)
    .where(others ? or(eq(usersTable.id, actor.id), others) : eq(usersTable.id, actor.id))
    .orderBy(usersTable.id).for(mode);
  const byId = new Map(members.map(member => [member.id, member]));
  const current = byId.get(actor.id);
  if (!current?.isActive || current.clerkUserId !== actor.clerkUserId ||
      current.role !== actor.role || current.companyId !== actor.companyId) {
    throw new CompanyAccessError(403, "Membership changed", "MEMBERSHIP_INACTIVE");
  }
  return byId;
}

export async function lockActiveScope(tx: Store, companyId: number, actor: User, participantIds: number[] = []) {
  await lockCompany(tx, companyId);
  return lockMembers(tx, actor, participantIds.length ? inArray(usersTable.id, participantIds) : undefined);
}

export async function companyWrite(req: Request, res: Response, write: (tx: CompanyTx) => Promise<unknown>, status = 200) {
  try {
    const result = await db.transaction(write);
    if (status === 204) res.sendStatus(status);
    else res.status(status).json(result);
  } catch (error) {
    if (error instanceof CompanyAccessError) {
      res.status(error.status).json({ error: error.message, code: error.code });
      return;
    }
    req.log?.error("Company write failed");
    res.status(500).json({ error: "Company write failed" });
  }
}
