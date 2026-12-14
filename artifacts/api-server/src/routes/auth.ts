import { Router, type IRouter } from "express";
import { getAuth } from "@clerk/express";
import { companiesTable, db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { GetMeResponse, GetMyRoleResponse } from "@workspace/api-zod";

const router: IRouter = Router();

export const requireIdentity = async (req: any, res: any, next: any) => {
  res.set("Cache-Control", "no-store");
  const auth = getAuth(req);
  const userId = auth?.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.clerkUserId, userId));

  if (user && !user.isActive) {
    res.status(403).json({ error: "User account is inactive", code: "MEMBERSHIP_INACTIVE" });
    return;
  }
  if (user && user.role !== "super_admin") {
    const [company] = user.companyId == null ? [] : await db.select().from(companiesTable)
      .where(eq(companiesTable.id, user.companyId));
    if (!company?.isActive) {
      res.status(403).json({ error: "Company is inactive", code: "MEMBERSHIP_INACTIVE" });
      return;
    }
    req.companyName = company.name;
  }

  req.membership = user;
  req.clerkUserId = userId;
  next();
};

export const requireAuth = (req: any, res: any, next: any) =>
  requireIdentity(req, res, () => {
    if (!req.membership) {
      res.status(403).json({ error: "Membership required", code: "MEMBERSHIP_INACTIVE" });
      return;
    }
    next();
  });

router.get("/users/me", requireIdentity, async (req: any, res): Promise<void> => {
  const user = req.membership;

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  res.json(GetMeResponse.parse({
    id: user.id,
    clerkUserId: user.clerkUserId,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    role: user.role,
    companyId: user.companyId,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
  }));
});

router.get("/users/me/role", requireIdentity, async (req: any, res): Promise<void> => {
  const user = req.membership;

  if (!user) {
    // A Clerk sign-in (including recovery) never creates or relinks membership.
    res.status(404).json({ error: "User not found. Please complete onboarding." });
    return;
  }

  res.json(GetMyRoleResponse.parse({
    userId: user.id,
    role: user.role,
    companyId: user.companyId,
    companyName: req.companyName ?? null,
  }));
});

export default router;
