import type {
  ChallengeDiagnostic,
  DiagnosticChallenge,
  DiagnosticRound,
  DiagnosticAnswer,
  DiagnosticAction,
} from "../../api-client-react/src/generated/api.schemas";
import { groups, edition } from "./rubric";
export { groups, edition };
export type {
  ChallengeDiagnostic as RecordData,
  DiagnosticRound as Round,
  DiagnosticAnswer as Answer,
  DiagnosticAction as Action,
};
export type Challenge = DiagnosticChallenge;

export function scope(selected: string[]) {
  return groups.filter((c) => selected.includes(c.id));
}
export const questions = (ids: string[]) =>
  scope(ids).flatMap((c) => c.questions);
export const answerFor = (r: DiagnosticRound, id: string) =>
  r.answers.find((a) => a.question === id);
export function average(
  c: (typeof groups)[number],
  r: DiagnosticRound,
  key: "score" | "target" = "score",
) {
  const values = c.questions.flatMap((q) => {
    const a = answerFor(r, q.id);
    return !a?.excluded && a?.[key] !== undefined ? [a[key]] : [];
  });
  return values.length
    ? values.reduce((s, v) => s + v, 0) / values.length
    : undefined;
}
export function validDate(v: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v
  );
}
function checkRound(
  d: ChallengeDiagnostic,
  r: DiagnosticRound,
  complete: boolean,
  earliest: string,
) {
  const ids = new Set(questions(d.selected).map((q) => q.id));
  const baseline = d.rounds[0];
  if (!validDate(r.date) || (complete && r.date < earliest))
    return "Choose a valid date on or after " + earliest + ".";
  if (complete && !r.assessor.trim()) return "Enter the assessor’s name.";
  for (const a of r.answers) {
    if (!ids.delete(a.question))
      return "Check for duplicate or unrelated questions.";
    const b = baseline && answerFor(baseline, a.question);
    if (b && (b.excluded !== a.excluded || b.target !== a.target))
      return "Keep the baseline scope and targets for a fair comparison.";
    if (a.excluded) {
      if (a.score !== undefined || a.target !== undefined)
        return "Excluded questions cannot have scores.";
    } else {
      for (const n of [a.score, a.target]) {
        if (n !== undefined && ![1, 2, 3, 4].includes(n))
          return "Choose a whole score between 1 and 4.";
      }
      if (complete && a.score === undefined)
        return "Score each relevant question before recording the round.";
    }
  }
  if (complete && ids.size)
    return "Score or mark every question as not applicable.";
  if (complete && scope(d.selected).some((c) => average(c, r) === undefined))
    return "Score at least one question in each challenge. Remove a challenge at triage if none apply.";
  return "";
}
export function validate(d: ChallengeDiagnostic) {
  if (d.edition !== edition) return "Unknown rubric edition.";
  if (
    !Number.isSafeInteger(d.companyId) ||
    d.companyId < 1 ||
    !d.lead.trim() ||
    !validDate(d.date)
  )
    return "Enter an organisation, MICM lead and contact date.";
  if (d.selected.length > 5 || scope(d.selected).length !== d.selected.length)
    return "Choose up to five distinct challenges.";
  if (d.referral && (d.selected.length || d.rounds.length || d.actions.length))
    return "A referral cannot include diagnostic scores.";
  if (!d.selected.length && d.rounds.length) return "Select a challenge first.";
  if (d.reviewDate && !validDate(d.reviewDate)) return "Check the review date.";
  if (
    d.actions.some(
      (a) =>
        !d.rounds.length ||
        !d.selected.includes(a.challenge) ||
        !a.step.trim() ||
        (a.due && !validDate(a.due)),
    )
  )
    return "Check the action, challenge and due date.";
  let date = d.date;
  for (const round of d.rounds) {
    const error = checkRound(d, round, true, date);
    if (error) return error;
    date = round.date;
  }
  return checkRound(d, d.draft, false, date);
}
export function historyIntact(
  prev: ChallengeDiagnostic | undefined,
  d: ChallengeDiagnostic,
) {
  const count = prev?.rounds.length ?? 0;
  if (d.rounds.length < count || d.rounds.length > count + 1) return false;
  if (!prev) return true;
  if (d.companyId !== prev.companyId || d.id !== prev.id) return false;
  if (!count) return true;
  // Compare explicit fields, independent of JSONB object key ordering.
  if (
    d.date !== prev.date ||
    d.site !== prev.site ||
    d.contact !== prev.contact ||
    d.lead !== prev.lead ||
    d.notes !== prev.notes ||
    d.selected.join() !== prev.selected.join()
  )
    return false;
  return prev.rounds.every((old, i) => {
    const r = d.rounds[i];
    return (
      old.date === r.date &&
      old.assessor === r.assessor &&
      old.answers.length === r.answers.length &&
      old.answers.every((a, j) => {
        const b = r.answers[j];
        return (
          a.question === b.question &&
          a.score === b.score &&
          a.target === b.target &&
          a.excluded === b.excluded &&
          a.evidence === b.evidence
        );
      })
    );
  });
}
