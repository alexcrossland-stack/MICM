import { createContext, useContext } from "react";
import {
  edition,
  type RecordData,
  type Round,
  type Challenge,
  average,
} from "../../../../lib/diagnostic/src";
export * from "../../../../lib/diagnostic/src";
export const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
};
export const dateLabel = (d: string) =>
  d
    ? new Date(d + "T12:00:00").toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";
export const blankRound = (assessor = ""): Round => ({
  assessor,
  date: today(),
  answers: [],
});
export const fresh = (): RecordData => ({
  id: crypto.randomUUID(),
  companyId: 0,
  edition,
  revision: 0,
  lead: "",
  date: today(),
  site: "",
  contact: "",
  notes: "",
  referral: false,
  selected: [],
  draft: blankRound(),
  rounds: [],
  actions: [],
  reviewDate: "",
});
export type Company = { id: number; name: string };
export type Entry = { data: RecordData; name: string };
export const stateLabel = (d: RecordData) =>
  d.referral
    ? "Referred"
    : d.rounds.length > 1
      ? "Reviewed"
      : d.rounds.length
        ? "Baseline recorded"
        : d.draft.answers.length
          ? "Scoring"
          : "Pre-diagnostic";
export const change = (c: Challenge, r: Round, b: Round) =>
  average(c, r)! - average(c, b)!;
export const fmt = (n?: number) => (n === undefined ? "—" : n.toFixed(2));
export const signed = (n: number) => (n > 0 ? "+" : "") + fmt(n);

export const CatalogueContext = createContext<Challenge[]>([]);
export function useCatalogue() {
  const catalogue = useContext(CatalogueContext);
  const scope = (ids: string[]) => catalogue.filter((c) => ids.includes(c.id));
  return {
    catalogue,
    scope,
    questions: (ids: string[]) => scope(ids).flatMap((c) => c.questions),
  };
}
