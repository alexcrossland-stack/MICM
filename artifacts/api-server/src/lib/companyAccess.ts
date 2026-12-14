import type { Request, Response } from "express";
import { companiesTable, db, usersTable, type User } from "@workspace/db";
import { and, eq, inArray, isNull, or } from "drizzle-orm";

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

export async function lockActor(tx: Store, actor: User) {
  const [current] = await tx.select().from(usersTable).where(eq(usersTable.id, actor.id)).for("share");
  if (!current?.isActive || current.clerkUserId !== actor.clerkUserId ||
      current.role !== actor.role || current.companyId !== actor.companyId) {
    throw new CompanyAccessError(403, "Membership changed", "MEMBERSHIP_INACTIVE");
  }
}

export async function lockActiveScope(tx: Store, companyId: number, actor: User) {
  await lockCompany(tx, companyId);
  await lockActor(tx, actor);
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
