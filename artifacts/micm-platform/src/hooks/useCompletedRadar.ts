import { useState } from "react";
import {
  useGetProgressOverTime, type AssessmentCycle, type CompanyDashboard, type CompanyReport, type RadarData,
} from "@workspace/api-client-react";

type Summary = CompanyDashboard | CompanyReport;

// The assessment detail radar can still be cached with pre-completion answers.
export function latestRadar(summary?: Summary, assessments?: AssessmentCycle[]): RadarData | undefined {
  if (!summary?.latestAssessmentId || summary.completionDateNeedsReview) return;
  if ("domainSummaries" in summary) {
    const cycle = assessments?.find(c => c.id === summary.latestAssessmentId);
    return {
      domains: summary.domainSummaries.map(d => d.domainName),
      series: [{ label: cycle?.name ?? "Latest completed assessment", scores: summary.domainSummaries.map(d => d.averageScore ?? null) }],
    };
  }
  const result = summary.latestResults;
  if (result?.assessmentId !== summary.latestAssessmentId) return;
  return {
    domains: result.aggregateScores.map(d => d.domainName),
    series: [{ label: result.assessmentName, scores: result.aggregateScores.map(d => d.score ?? null) }],
  };
}

export function useCompletedRadar(assessments?: AssessmentCycle[], summary?: Summary) {
  const latestId = summary?.latestAssessmentId;
  const [overlay, setOverlay] = useState<{ latestId: number; ids: number[] }>();
  // A manual comparison applies only to the result it was chosen against.
  const selectedAssessmentIds = latestId == null ? []
    : overlay?.latestId === latestId ? overlay.ids : [latestId];
  const companyId = summary && "companyId" in summary ? summary.companyId : undefined;
  const { data, isLoading } = useGetProgressOverTime(
    { companyId: companyId ?? 0 },
    { query: { enabled: !!companyId && !!latestId } as any },
  );
  const history = summary && "progressData" in summary ? summary.progressData : data;
  const dated = new Map(history?.cycles.map(c => [c.assessmentId, c]));
  const sortedAssessments = (assessments ?? []).flatMap(cycle => {
    const completedAt = cycle.id === latestId ? summary?.latestCompletedAt : dated.get(cycle.id)?.completedAt;
    return latestId && cycle.status === "completed" && completedAt ? [{ ...cycle, completedAt }] : [];
  }).sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt) || b.id - a.id);

  const latest = latestRadar(summary, assessments);
  const comparing = selectedAssessmentIds.length > 1 || selectedAssessmentIds[0] !== latestId;
  const radarData = !latest || !selectedAssessmentIds.length ? undefined : !comparing ? latest : {
    domains: latest.domains,
    series: selectedAssessmentIds.flatMap(id => {
      const cycle = dated.get(id);
      return cycle ? [{
        label: cycle.assessmentName,
        questionSetSignature: cycle.questionSetSignature,
        scores: cycle.domainScores.map(d => d.score ?? null),
      }] : [];
    }),
  };

  return {
    sortedAssessments, selectedAssessmentIds,
    setSelectedAssessmentIds: (ids: number[]) => latestId && setOverlay({ latestId, ids }),
    radarData, radarLoading: comparing && isLoading,
  };
}
