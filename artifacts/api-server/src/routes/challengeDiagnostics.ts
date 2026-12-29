import { Router } from "express";
import { desc, eq } from "drizzle-orm";
import {
  db,
  challengeDiagnosticsTable as records,
  companiesTable,
} from "@workspace/db";
import {
  ListChallengeDiagnosticsResponse,
  SaveChallengeDiagnosticBody,
  SaveChallengeDiagnosticResponse,
} from "@workspace/api-zod";
import { historyIntact, validate } from "../../../../lib/diagnostic/src";
import { staffRubric } from "../lib/staffRubric";
import { requireAuth } from "./auth";
import {
  questionActor,
  questionRoute,
  QuestionError,
} from "../lib/assessmentQuestions";
import { recordAuditEvent } from "../lib/audit";

const router = Router();
router.get(
  "/challenge-diagnostics/rubric",
  requireAuth,
  questionRoute(async (req, res) => {
    await questionActor(req, true);
    res.set("Cache-Control", "private, no-store").json(staffRubric());
  }),
);
router.get(
  "/challenge-diagnostics",
  requireAuth,
  questionRoute(async (req, res) => {
    await questionActor(req, true);
    const rows = await db
      .select({ document: records.document })
      .from(records)
      .innerJoin(companiesTable, eq(records.companyId, companiesTable.id))
      .where(eq(companiesTable.isActive, true))
      .orderBy(desc(records.updatedAt));
    res
      .set("Cache-Control", "no-store")
      .json(
        ListChallengeDiagnosticsResponse.parse(rows.map((r) => r.document)),
      );
  }),
);

router.put(
  "/challenge-diagnostics",
  requireAuth,
  questionRoute(async (req, res) => {
    const actor = await questionActor(req, true);
    const input = SaveChallengeDiagnosticBody.strict().safeParse(req.body);
    if (!input.success)
      throw new QuestionError(400, "Check diagnostic fields and lengths.");
    const d = input.data;
    const error = validate(d);
    if (error) throw new QuestionError(400, error);
    const saved = await db.transaction(async (tx) => {
      const [company] = await tx
        .select()
        .from(companiesTable)
        .where(eq(companiesTable.id, d.companyId))
        .for("update");
      if (!company?.isActive)
        throw new QuestionError(409, "Choose an active company.");
      const [row] = await tx
        .select()
        .from(records)
        .where(eq(records.id, d.id))
        .for("update");
      const old = row && SaveChallengeDiagnosticResponse.parse(row.document);
      if ((row?.revision ?? 0) !== d.revision || !historyIntact(old, d))
        throw new QuestionError(
          409,
          "This record has changed or its history is locked. Reopen the latest version.",
        );
      const document = { ...d, revision: d.revision + 1 };
      const values = {
        id: d.id,
        companyId: d.companyId,
        revision: document.revision,
        document,
      };
      if (row) await tx.update(records).set(values).where(eq(records.id, d.id));
      else await tx.insert(records).values(values);
      await recordAuditEvent(
        req,
        {
          currentUser: actor,
          eventType: "challenge_diagnostic.saved",
          companyId: d.companyId,
          targetType: "challenge_diagnostic",
          targetId: d.id,
          metadata: {
            revision: document.revision,
            rounds: d.rounds.length,
            challengeCount: d.selected.length,
          },
        },
        tx,
      );
      return document;
    });
    res.json(SaveChallengeDiagnosticResponse.parse(saved));
  }),
);
export default router;
