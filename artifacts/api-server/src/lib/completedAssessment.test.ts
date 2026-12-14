import { describe, expect, it, vi } from "vitest";
import { aggregateDomains, selectCompleted } from "./completedAssessment";

vi.mock("@workspace/db", () => ({}));

describe("completed assessment selection", () => {
  const cycle = {
    id: 10, companyId: 1, status: "completed", createdAt: new Date("2026-01-01"),
    completedAt: new Date("2026-02-01"),
  };
  const legacy = { ...cycle, completedAt: null };
  const audit = {
    companyId: 1, eventType: "assessment.status_changed", targetType: "assessment", targetId: "10",
    metadata: { previousStatus: "active", nextStatus: "completed" }, createdAt: new Date("2026-01-15"),
  };

  it("uses completion then descending ID, independent of input order or later edits", () => {
    const rows = [cycle, { ...cycle, id: 9 }, { ...cycle, id: 11, status: "active" },
      { ...cycle, id: 12, completedAt: new Date("2026-01-20"), updatedAt: new Date("2026-03-01") }];
    for (const input of [rows, [...rows].reverse()]) {
      const result = selectCompleted(input, [audit]);
      expect(result.latest?.id).toBe(10);
      expect(result.dated.map(c => c.id)).toEqual([12, 9, 10]);
    }
  });

  it("does not rank an unresolved completion, even alongside known results", () => {
    for (const logs of [[], [audit, audit], [{ ...audit, targetType: "user" }],
      [{ ...audit, metadata: { previousStatus: "draft", nextStatus: "completed" } }],
      [{ ...audit, createdAt: new Date("2025-01-01") }]]) {
      const result = selectCompleted([legacy, { ...cycle, id: 11 }], logs);
      expect(result.latest).toBeUndefined();
      expect(result.completionDateNeedsReview).toBe(true);
      expect(result.dated.map(c => c.id)).toEqual([11]);
    }
    expect(selectCompleted([legacy], [audit]).latest?.completedAt).toEqual(audit.createdAt);
    expect(selectCompleted([], []).completionDateNeedsReview).toBe(false);
  });

  it("rejects an audit contradicted by a later status transition", () => {
    const reopened = { ...audit, metadata: { previousStatus: "completed", nextStatus: "active" },
      createdAt: new Date("2026-01-16") };
    expect(selectCompleted([legacy], [reopened, audit]).completionDateNeedsReview).toBe(true);
  });

  it("averages included snapshot answers across respondents and distinguishes zero from absent", () => {
    const domains = ["Strategy", "Operations", "People"].map((name, id) => ({ id: id + 1, name }));
    const answers = [0, 2, 2, 4, 0, 4].map((score, i) => ({ score, assessmentQuestionId: [1, 2, 1, 2, 3, 4][i] }));
    const scores = aggregateDomains(domains, { 1: 1, 2: 1, 3: 2 }, answers);
    expect(scores.map(d => d.score)).toEqual([2, 0, null]);
  });
});
