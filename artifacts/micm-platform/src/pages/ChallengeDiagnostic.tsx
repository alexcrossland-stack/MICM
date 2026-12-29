import { useEffect, useState } from "react";
import {
  getChallengeRubric,
  listChallengeDiagnostics,
  listCompanies,
  saveChallengeDiagnostic,
} from "@workspace/api-client-react";
import { useCurrentUser } from "@/hooks/useAuth";
import { Workspace } from "../diagnostic/Workspace";
import {
  edition,
  type Company,
  type Entry,
  type Challenge,
} from "../diagnostic/model";

export default function ChallengeDiagnostic() {
  const { isSuperAdmin, isLoaded, clerkUser } = useCurrentUser();
  if (!isLoaded) return <p>Checking access…</p>;
  if (!isSuperAdmin) return <p>MICM Super Admin access required.</p>;
  return <StaffWorkspace key={clerkUser?.id} />;
}
function StaffWorkspace() {
  const [data, set] = useState<{
    companies: Company[];
    entries: Entry[];
    catalogue: Challenge[];
  }>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: "no-store" as const };
    Promise.all([
      listCompanies({ isActive: true }, options),
      listChallengeDiagnostics(options),
      getChallengeRubric(options),
    ])
      .then(([companies, records, rubric]) => {
        if (rubric.edition !== edition)
          throw new Error("Check the active rubric.");
        if (!controller.signal.aborted)
          set({
            companies,
            catalogue: rubric.catalogue,
            entries: records.map((data) => ({
              data,
              name:
                companies.find((c) => c.id === data.companyId)?.name ??
                "Unknown company",
            })),
          });
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => controller.abort();
  }, []);
  if (failed)
    return (
      <p role="alert">
        Could not load diagnostics. Check your access and refresh the page.
      </p>
    );
  if (!data) return <p>Loading diagnostics…</p>;
  return (
    <Workspace
      catalogue={data.catalogue}
      companies={data.companies}
      initial={data.entries}
      persist={async ({ data }) => {
        try {
          return await saveChallengeDiagnostic(data);
        } catch (e) {
          throw new Error(
            (e as { status?: number }).status === 409
              ? "This case has changed or the company is archived. Refresh before editing."
              : "Could not save this case. Check your connection and permissions.",
          );
        }
      }}
    />
  );
}
