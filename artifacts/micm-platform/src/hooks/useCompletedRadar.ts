import { useState } from "react";
import {
  useGetProgressOverTime, type AssessmentCycle, type CompanyDashboard, type CompanyReport,
} from "@workspace/api-client-react";
import type { RadarOverlayData } from "@/components/RadarOverlay";

type Summary = CompanyDashboard | CompanyReport;

// The assessment detail radar can still be cached with pre-completion answers.
export function latestRadar(summary?: Summary, assessments?: AssessmentCycle[]): RadarOverlayData | undefined {
  if (!summary?.latestAssessmentId || summary.completionDateNeedsReview) return;
  if ("domainSummaries" in summary) {
    const cycle = assessments?.find(c => c.id === summary.latestAssessmentId);
    return {
      domains: summary.domainSummaries.map(d => d.domainName),
      series: [{ assessmentId: summary.latestAssessmentId, label: cycle?.name ?? "Latest completed assessment", scores: summary.domainSummaries.map(d => d.averageScore ?? null) }],
    };
  }
  const result = summary.latestResults;
  if (result?.assessmentId !== summary.latestAssessmentId) return;
  return {
    domains: result.aggregateScores.map(d => d.domainName),
    series: [{ assessmentId: result.assessmentId, label: result.assessmentName, scores: result.aggregateScores.map(d => d.score ?? null) }],
  };
}

export function useCompletedRadar(assessments?: AssessmentCycle[], summary?: Summary) {
  const dashboard = summary && "companyId" in summary ? summary : undefined;
  const report = summary && "progressData" in summary ? summary : undefined;
  const companyId = dashboard?.companyId ?? report?.company.id;
  const latestId = summary?.completionDateNeedsReview ? null : summary?.latestAssessmentId ?? null;
  const [overlay, setOverlay] = useState<{ companyId: number; latestId: number | null; ids: number[] }>();
  const { data, isLoading } = useGetProgressOverTime(
    { companyId: companyId ?? 0 },
    { query: { enabled: !!dashboard?.completedAssessments } as any },
  );
  const history = report?.progressData ?? data;
  const dated = new Map(history?.cycles.filter(c => c.completedAt).map(c => [c.assessmentId, c]));
  const sortedAssessments = (assessments ?? []).flatMap(cycle => {
    const completedAt = dated.get(cycle.id)?.completedAt ?? (cycle.id === latestId ? summary?.latestCompletedAt : null);
    return cycle.companyId === companyId && cycle.status === "completed" && completedAt ? [{ ...cycle, completedAt }] : [];
  }).sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt) || b.id - a.id);

  // An unknown date prevents automatic ranking, not explicit comparisons of known dates.
  const manual = overlay && overlay.companyId === companyId && overlay.latestId === latestId;
  const selectedAssessmentIds = manual
    ? overlay.ids.filter(id => sortedAssessments.some(a => a.id === id))
    : latestId == null ? [] : [latestId];

  let radarData: RadarOverlayData | undefined;
  if (selectedAssessmentIds.length === 1 && selectedAssessmentIds[0] === latestId) {
    radarData = latestRadar(summary, assessments);
  } else {
    const selected = selectedAssessmentIds.flatMap(id => dated.get(id) ?? []);
    if (selected.length) {
      radarData = {
        domains: selected[0].domainScores.map(d => d.domainName),
        series: selected.map(cycle => ({
          assessmentId: cycle.assessmentId,
          label: cycle.assessmentName,
          questionSetSignature: cycle.questionSetSignature,
          scores: cycle.domainScores.map(d => d.score ?? null),
        })),
      };
    }
  }

  return {
    sortedAssessments, selectedAssessmentIds, radarData,
    setSelectedAssessmentIds: (ids: number[]) => {
      if (companyId != null) setOverlay({ companyId, latestId, ids });
    },
    radarLoading: !radarData && isLoading,
  };
}
