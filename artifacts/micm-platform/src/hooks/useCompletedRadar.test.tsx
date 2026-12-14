import { useState, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AssessmentCycle, CompanyDashboard, CompanyReport } from "@workspace/api-client-react";
import { OverlayRadarAndTable } from "@/components/RadarOverlay";
import { useCompletedRadar } from "./useCompletedRadar";

const history = [11, 12].map((id, i) => ({
  assessmentId: id, assessmentName: "Annual review", completedAt: "2026-01-01T00:00:00Z",
  questionSetSignature: String(id),
  domainScores: [{ domainId: 1, domainName: "Strategy", score: i * 4 }],
}));
const assessments: AssessmentCycle[] = [11, 12, 13].map(id => ({
  id, companyId: 1, status: "completed", name: "Annual review",
  assignedUserIds: [], completedUserIds: [], createdAt: "", updatedAt: "",
}));
const dashboard: CompanyDashboard = {
  companyId: 1, completionDateNeedsReview: true, latestAssessmentId: null,
  totalAssessments: 3, completedAssessments: 3, activeActions: 0, completedActions: 0,
  totalUsers: 1, domainSummaries: [],
};

vi.mock("@workspace/api-client-react", () => ({
  useGetProgressOverTime: (_params: unknown, options: { query: { enabled: boolean } }) => ({
    data: options.query.enabled ? { cycles: history } : undefined, isLoading: false,
  }),
}));

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  RadarChart: ({ children, data }: { children: ReactNode; data: object[] }) =>
    <div>{JSON.stringify(data)}{children}</div>,
  Radar: ({ dataKey, name }: { dataKey: string; name: string }) => <span>{dataKey}:{name}</span>,
  PolarGrid: () => null, PolarAngleAxis: () => null, PolarRadiusAxis: () => null,
  Legend: () => null, Tooltip: () => null,
}));

function Radar({ summary, select }: { summary: CompanyDashboard | CompanyReport; select?: number[] }) {
  const [pending, setPending] = useState(select);
  const radar = useCompletedRadar("assessmentCycles" in summary ? summary.assessmentCycles : assessments, summary);
  if (pending) {
    setPending(undefined);
    radar.setSelectedAssessmentIds(pending);
  }
  return <>
    <div>Options:{radar.sortedAssessments.map(a => a.id).join(",")}</div>
    <div>Selected:{radar.selectedAssessmentIds.join(",")}</div>
    <OverlayRadarAndTable radarData={radar.radarData} isLoading={radar.radarLoading} emptyMessage="No automatic result" />
  </>;
}

describe("completed radar", () => {
  it("permits explicit dated comparisons without ranking the undated completion", () => {
    const initial = renderToStaticMarkup(<Radar summary={dashboard} />);
    expect(initial).toContain("Options:12,11");
    expect(initial).toContain("Selected:</div>");
    expect(initial).toContain("No automatic result");
    const chosen = renderToStaticMarkup(<Radar summary={dashboard} select={[11, 12, 13]} />);
    expect(chosen).toContain("Selected:11,12</div>");
    expect(chosen).toContain("different question sets");
    expect(chosen).toContain("Critical (0.00)");
    expect(chosen).toContain("Strong (4.00)");
  });

  it("uses only the selected company's visible, dated, completed report cycles", () => {
    const report: CompanyReport = {
      company: { id: 1, name: "Test", currentChallenges: [], stakeholderEngagement: [], isActive: true, createdAt: "", updatedAt: "" },
      completionDateNeedsReview: true, latestAssessmentId: null,
      assessmentCycles: [
        assessments[0], { ...assessments[1], companyId: 2 }, { ...assessments[2], status: "active" },
      ],
      progressData: { cycles: [...history, { ...history[1], assessmentId: 13 }] },
      actions: [], criterionNotes: [],
    };
    const markup = renderToStaticMarkup(<Radar summary={report} select={[11, 12, 13]} />);
    expect(markup).toContain("Options:11</div>");
    expect(markup).toContain("Selected:11</div>");
    expect(markup).toContain("Critical (0.00)");
    expect(markup).not.toContain("Strong (4.00)");
  });

  it("keeps distinct Recharts data keys and labels for identical names and dates", () => {
    const known = { ...dashboard, completionDateNeedsReview: false, latestAssessmentId: 12,
      latestCompletedAt: history[1].completedAt, domainSummaries: [{ domainId: 1, domainName: "Strategy", averageScore: 4 }] };
    const markup = renderToStaticMarkup(<Radar summary={known} select={[11, 12]} />).replaceAll("&quot;", '"');
    expect(markup).toContain('"assessment-11":0');
    expect(markup).toContain('"assessment-12":4');
    expect(markup).toContain("assessment-11:Annual review (#11)");
    expect(markup).toContain("assessment-12:Annual review (#12)");
  });
});
