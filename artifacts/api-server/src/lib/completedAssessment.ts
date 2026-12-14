import { and, eq, inArray } from "drizzle-orm";
import {
  auditLogsTable, db, domainsTable, scoresTable,
  type AssessmentCycle, type AuditLog,
} from "@workspace/db";
import { questionScoreContext } from "./assessmentQuestions";
import { scoreScope } from "./workScope";

type Cycle = Pick<AssessmentCycle, "id" | "companyId" | "status" | "createdAt" | "completedAt">;
type Audit = Pick<AuditLog, "companyId" | "eventType" | "targetType" | "targetId" | "metadata" | "createdAt">;
type Domain = { id: number; name: string };

function auditCompletion(cycle: Cycle, audits: Audit[]) {
  const events = audits.filter(event =>
    event.companyId === cycle.companyId && event.targetType === "assessment" &&
    event.targetId === String(cycle.id) && event.eventType === "assessment.status_changed"
  );
  const completions = events.filter(event => event.metadata.nextStatus === "completed");
  if (completions.length !== 1) return null;
  const completion = completions[0];
  if (completion.metadata.previousStatus !== "active" || !(completion.createdAt >= cycle.createdAt)) return null;
  // A later transition (or an indistinguishable timestamp) makes the audit unreliable.
  if (events.some(event => event !== completion && event.createdAt >= completion.createdAt)) return null;
  return completion.createdAt;
}

export function selectCompleted<T extends Cycle>(cycles: T[], audits: Audit[]) {
  const completed = cycles.filter(cycle => cycle.status === "completed");
  const dated = completed.flatMap(cycle => {
    const { completedAt, ...rest } = cycle;
    const resolved = completedAt ?? auditCompletion(cycle, audits);
    return resolved ? [{ ...rest, completedAt: resolved }] : [];
  }).sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime() || a.id - b.id);

  // Keep dated history, but an undated completion could be newer than every entry.
  const completionDateNeedsReview = dated.length !== completed.length;
  const latest = completionDateNeedsReview ? undefined : dated.at(-1);
  return { dated, latest, completionDateNeedsReview, summary: {
    completionDateNeedsReview,
    latestAssessmentId: latest?.id ?? null,
    latestCompletedAt: latest?.completedAt.toISOString() ?? null,
  } };
}

export async function completedAssessments(companyId: number, cycles: AssessmentCycle[]) {
  const scoped = cycles.filter(cycle => cycle.companyId === companyId);
  const legacyIds = scoped.filter(c => c.status === "completed" && !c.completedAt).map(c => String(c.id));
  const audits = legacyIds.length ? await db.select().from(auditLogsTable).where(and(
    eq(auditLogsTable.companyId, companyId),
    eq(auditLogsTable.targetType, "assessment"),
    eq(auditLogsTable.eventType, "assessment.status_changed"),
    inArray(auditLogsTable.targetId, legacyIds),
  )) : [];
  return selectCompleted(scoped, audits);
}

function mean(values: number[]) {
  return values.length ? Math.round(values.reduce((sum, n) => sum + n, 0) / values.length * 100) / 100 : null;
}

export function aggregateDomains(
  domains: Domain[], domainByQuestionId: Record<number, number>,
  answers: { assessmentQuestionId: number; score: number }[],
) {
  const values = new Map(domains.map(d => [d.id, [] as number[]]));
  for (const answer of answers) {
    values.get(domainByQuestionId[answer.assessmentQuestionId])?.push(answer.score);
  }
  return domains.map(domain => {
    const score = mean(values.get(domain.id)!);
    const band = score == null ? null : score <= 1 ? "Critical" : score <= 2 ? "Weak" : score <= 3 ? "Developing" : "Strong";
    return { domainId: domain.id, domainName: domain.name, score, band };
  });
}

export async function cycleScores(
  cycle: AssessmentCycle, domains: Domain[], context?: Awaited<ReturnType<typeof questionScoreContext>>,
) {
  const snapshot = context ?? await questionScoreContext(cycle.id);
  // Aggregate all eligible assignees, including global scorers, without loading their identities.
  const answers = await db.select({
    assessmentQuestionId: scoresTable.assessmentQuestionId, score: scoresTable.score,
  }).from(scoresTable).where(scoreScope(cycle));
  const domainScores = aggregateDomains(domains, snapshot.domainByQuestionId, answers);
  const overallScore = mean(domainScores.flatMap(d => d.score == null ? [] : [d.score]));
  return { domainScores, overallScore, questionSetSignature: snapshot.signature };
}

export async function completedProgress(selection: Awaited<ReturnType<typeof completedAssessments>>) {
  const domains = await db.select().from(domainsTable).orderBy(domainsTable.orderIndex);
  const cycles = await Promise.all(selection.dated.map(async cycle => ({
    assessmentId: cycle.id, assessmentName: cycle.name, completedAt: cycle.completedAt.toISOString(),
    ...await cycleScores(cycle, domains),
  })));
  return { cycles, completionDateNeedsReview: selection.completionDateNeedsReview };
}
