import { describe, expect, it } from "vitest";
import {
  average,
  groups as catalogue,
  edition,
  questions,
  historyIntact,
  validate,
  type RecordData,
} from "./src";

function sample(): RecordData {
  const draft = { date: "2026-12-19", assessor: "Advisor", answers: [] };
  return {
    id: "trial",
    revision: 1,
    companyId: 1,
    edition,
    site: "",
    lead: "Advisor",
    contact: "",
    date: "2026-12-18",
    notes: "",
    referral: false,
    selected: ["CH-01"],
    reviewDate: "",
    actions: [],
    draft,
    rounds: [
      {
        ...draft,
        answers: [
          {
            question: "Q31",
            score: 2,
            target: 4,
            excluded: false,
            evidence: "test",
          },
          { question: "Q32", score: 3, excluded: false, evidence: "" },
          { question: "Q26", excluded: true, evidence: "" },
        ],
      },
    ],
  };
}
describe("Challenge diagnostic", () => {
  it.each(catalogue)("records a baseline and review for $id", (challenge) => {
    const d = sample();
    d.selected = [challenge.id];
    d.rounds[0].answers = challenge.questions.map(({ id }) => ({
      question: id,
      score: 1,
      target: 4,
      excluded: false,
      evidence: "Initial visit",
    }));
    expect(validate(d)).toBe("");
    const next = structuredClone(d);
    next.rounds.push({
      ...d.rounds[0],
      answers: d.rounds[0].answers.map((a) => ({
        ...a,
        score: 4,
        evidence: "Review",
      })),
    });
    expect(validate(next)).toBe("");
    expect(historyIntact(d, next)).toBe(true);
    expect(average(challenge, next.rounds[0])).toBe(1);
    expect(average(challenge, next.rounds[1])).toBe(4);
    next.rounds[0].answers[0].score = 2;
    expect(historyIntact(d, next)).toBe(false);
    next.rounds[1].answers.pop();
    expect(validate(next)).toMatch(/every question/);
  });
  it("maps the complete frozen rubric and only shows selected questions", () => {
    expect(catalogue).toHaveLength(28);
    const qs = questions(catalogue.map((c) => c.id));
    expect(qs).toHaveLength(106);
    expect(new Set(qs.map((q) => q.id)).size).toBe(106);

    expect(questions(["CH-01", "CH-02"]).map((q) => q.id)).toEqual([
      "Q31",
      "Q32",
      "Q26",
      "Q34",
    ]);
  });
  it("ignores non-applicable items and requires a real score per challenge", () => {
    const d = sample();
    expect(validate(d)).toBe("");
    expect(average(catalogue[0], d.rounds[0])).toBe(2.5);
    d.rounds[0].answers = d.rounds[0].answers.map((a) => ({
      ...a,
      excluded: true,
      score: undefined,
      target: undefined,
    }));
    expect(validate(d)).toMatch(/at least one/);
  });
  it("locks evidence, targets, dates and scope across reviews", () => {
    const d = sample();
    const next = structuredClone(d);
    next.rounds.push(structuredClone(d.rounds[0]));
    const r = next.rounds[1];
    r.answers[0].score = 4;
    expect(validate(next)).toBe("");
    expect(historyIntact(d, next)).toBe(true);
    r.answers[0].target = 3;
    expect(validate(next)).toMatch(/scope/);
    r.answers[0].target = 4;
    r.answers[2].excluded = false;
    expect(validate(next)).toMatch(/scope/);
    r.answers[2].excluded = true;
    r.date = "2026-12-17";
    expect(validate(next)).toMatch(/date/);
    next.rounds[0].answers[0].evidence = "modified";
    expect(historyIntact(d, next)).toBe(false);
  });
  it("allows referral without scoring and rejects unrelated actions", () => {
    const d = sample();
    expect(validate({ ...d, referral: true, selected: [], rounds: [] })).toBe(
      "",
    );
    expect(validate({ ...d, referral: true })).toMatch(/referral/);
    d.actions.push({
      challenge: "CH-11",
      route: "Consultancy",
      step: "Layout",
      owner: "",
      due: "",
      status: "Not started",
    });
    expect(validate(d)).toMatch(/action/);
  });
});
