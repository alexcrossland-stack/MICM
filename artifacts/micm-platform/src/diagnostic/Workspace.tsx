import { useCatalogue, CatalogueContext, type Challenge } from "./model";
import { useEffect, useRef, useState } from "react";
import {
  ChartNoAxesColumn,
  FolderOpen,
  Plus,
  Search,
  ArrowRight,
} from "lucide-react";
import { Triage } from "./Triage";
import { Scoring } from "./Scoring";
import { Results } from "./Results";
import {
  average,
  change,
  fmt,
  signed,
  validate,
  blankRound,
  fresh,
  stateLabel,
  dateLabel,
  type RecordData,
  type Company,
  type Entry,
} from "./model";
import "./diagnostic.css";
type View = "triage" | "score" | "plan" | "register" | "trends";
type Props = {
  catalogue: Challenge[];
  initial: Entry[];
  companies?: Company[];
  persist: (entry: Entry) => Promise<RecordData>;
  refresh?: () => Promise<Entry[]>;
  clearTrial?: () => void;
};
export function Workspace({
  catalogue,
  initial,
  companies,
  persist,
  refresh,
  clearTrial,
}: Props) {
  const [entries, setEntries] = useState(initial);
  const [filter, setFilter] = useState("");
  const [view, setView] = useState<View>(
    initial.length ? "register" : "triage",
  );
  const [d, set] = useState(fresh),
    [localName, rename] = useState("");
  const [dirty, mark] = useState(false),
    [busy, pending] = useState(false),
    [message, say] = useState(""),
    [error, warn] = useState("");
  const top = useRef<HTMLDivElement>(null);
  const name = companies
    ? (companies.find((c) => c.id === d.companyId)?.name ?? "")
    : localName.trim();
  const editing = ["triage", "score", "plan"].includes(view);
  useEffect(() => {
    if (!dirty) return;
    const checkLink = (e: MouseEvent) => {
      if (
        e.target instanceof Element &&
        e.target.closest("a[href]") &&
        !e.ctrlKey &&
        !e.metaKey &&
        !confirm("Leave without saving the latest changes?")
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("click", checkLink, true);
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", guard);
    return () => {
      window.removeEventListener("beforeunload", guard);
      document.removeEventListener("click", checkLink, true);
    };
  }, [dirty]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => say(""), 4000);
    return () => window.clearTimeout(timer);
  }, [message]);
  function patch(v: Partial<RecordData>) {
    mark(true);
    set({ ...d, ...v });
    say("");
    warn("");
  }
  function move(v: View) {
    setFilter("");
    setView(v);
    warn("");
    say("");
    top.current?.scrollIntoView({ block: "start" });
  }
  async function leave(v: View, entry?: Entry) {
    if (dirty && !confirm("Leave without saving the latest changes?")) return;
    mark(false);
    set(entry?.data ?? fresh());
    rename(entry?.name ?? "");
    move(v);
    if (refresh && (v === "register" || v === "trends")) {
      pending(true);
      try {
        setEntries(await refresh());
      } catch {
        fail(
          "Could not refresh cases. Showing the last loaded list. Select Cases or Trends to retry.",
        );
      } finally {
        pending(false);
      }
    }
  }
  function fail(s: string) {
    warn(s);
    say("");
    top.current?.scrollIntoView({ block: "start" });
    return false;
  }
  async function save(data: RecordData, after?: View, success = "Saved") {
    if (!name) return fail("Enter the organisation first.");
    const next = companies ? data : { ...data, companyId: 1 };
    const reason = validate(next);
    if (reason) return fail(reason);
    pending(true);
    try {
      const saved = await persist({ name, data: next });
      setEntries((old) => [
        { name, data: saved },
        ...old.filter((x) => x.data.id !== saved.id),
      ]);
      set(saved);
      mark(false);
      move(after ?? view);
      say(success);
      return true;
    } catch (e) {
      return fail(
        e instanceof Error ? e.message : "Unable to save. Please retry.",
      );
    } finally {
      pending(false);
    }
  }
  function finish() {
    const draft = blankRound(d.draft.assessor);
    const data = {
      ...d,
      rounds: [...d.rounds, d.draft],
      draft,
      reviewDate: "",
    };
    const reason = validate(data);
    if (reason) {
      fail(reason);
      return;
    }
    if (
      confirm(
        "Record these scores permanently? You can add a new review later.",
      )
    )
      void save(
        data,
        "plan",
        d.rounds.length ? "Review recorded" : "Baseline recorded",
      );
  }
  function review() {
    if (d.draft.answers.length) {
      move("score");
      return;
    }
    const draft = blankRound(d.draft.assessor || d.lead);
    if (draft.date < d.rounds.at(-1)!.date) draft.date = d.rounds.at(-1)!.date;
    draft.answers = d.rounds[0].answers.map((a) => ({
      question: a.question,
      excluded: a.excluded,
      target: a.target,
      evidence: "",
    }));
    patch({ draft });
    move("score");
  }
  const matches =
    view !== "register"
      ? []
      : entries.filter(
          ({ name, data }) =>
            !filter.trim() ||
            [
              name,
              data.site,
              data.lead,
              stateLabel(data),
              ...data.selected.map(
                (id) => id + " " + catalogue.find((c) => c.id === id)?.title,
              ),
            ]
              .join(" ")
              .toLowerCase()
              .includes(filter.toLowerCase().trim()),
        );
  return (
    <CatalogueContext.Provider value={catalogue}>
      <div
        ref={top}
        className={companies ? "dx-root dx-integrated" : "dx-root"}
      >
        <fieldset disabled={busy}>
          <header className="dx-nav">
            <b>{!companies && "MICM · "}Challenge diagnostic</b>
            <nav aria-label="Challenge diagnostic">
              <button
                aria-current={view === "triage" && !d.revision}
                onClick={() => leave("triage")}
              >
                <Plus size={16} />
                New diagnostic
              </button>
              <button
                aria-current={view === "register"}
                onClick={() => leave("register")}
              >
                <FolderOpen size={16} />
                Cases ({entries.length})
              </button>
              <button
                aria-current={view === "trends"}
                onClick={() => leave("trends")}
              >
                <ChartNoAxesColumn size={16} />
                Trends
              </button>
            </nav>
          </header>
          <div className="dx-body">
            {companies && (
              <div className="dx-notice">
                <b>Team trial</b> · Use sample data only. MICM Super Admins can
                see saved cases.
              </div>
            )}
            {!companies && (
              <div className="dx-notice">
                <b>Offline trial</b>　Use sample data only. Saved cases stay in
                this browser on this device. Nothing is sent to MICM.
              </div>
            )}
            {editing && view !== "triage" && (
              <div className="dx-between dx-client">
                <b>
                  {name} {d.site ? " · " + d.site : ""}
                </b>
                <span role="status" className={dirty ? "" : "dx-gain"}>
                  {busy
                    ? "Saving…"
                    : message || (dirty ? "Unsaved changes" : "Saved")}
                </span>
              </div>
            )}
            {error && (
              <div role="alert" className="dx-error">
                {error}
              </div>
            )}
            {(!editing || view === "triage") && (message || busy) && (
              <div role="status" className="dx-success">
                {busy ? (editing ? "Saving…" : "Refreshing cases…") : message}
              </div>
            )}
            {view === "triage" && (
              <Triage
                key={d.id}
                d={d}
                patch={patch}
                companies={companies}
                name={companies ? name : localName}
                rename={(s) => {
                  rename(s);
                  patch({});
                }}
                save={(start) => {
                  const draft = {
                    ...d.draft,
                    assessor: d.draft.assessor || d.lead,
                    date: d.draft.date < d.date ? d.date : d.draft.date,
                  };
                  void save(
                    { ...d, draft },
                    d.referral ? "register" : start ? "score" : "register",
                    d.referral
                      ? "Referral recorded"
                      : start
                        ? "Pre-diagnostic saved"
                        : "Draft saved",
                  );
                }}
              />
            )}
            {view === "score" && (
              <Scoring
                d={d}
                update={(draft) => patch({ draft })}
                save={() => void save(d)}
                finish={finish}
                back={() => move(d.rounds.length ? "plan" : "triage")}
              />
            )}
            {view === "plan" && (
              <Results
                d={d}
                patch={patch}
                save={() => save(d, undefined, "Improvement plan saved")}
                review={review}
              />
            )}
            {view === "register" && (
              <>
                <div className="dx-between dx-heading">
                  <div>
                    <div className="dx-kicker">MICM · Case register</div>
                    <h1>Saved cases</h1>
                    <p>
                      Reopen a pre-diagnostic, complete scoring or review an
                      action plan.
                    </p>
                  </div>
                  {!!entries.length && (
                    <div className="dx-search">
                      <Search size={17} />
                      <input
                        type="search"
                        aria-label="Search cases"
                        placeholder="Search company, lead, site or challenge"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                      />
                    </div>
                  )}
                </div>
                <div className="dx-stack">
                  {!entries.length && <p>No cases saved yet.</p>}
                  {entries.length > 0 && !matches.length && (
                    <p>No matching cases. Try a different search.</p>
                  )}
                  {matches.map((e) => (
                    <button
                      className="dx-case"
                      key={e.data.id}
                      onClick={() =>
                        leave(
                          e.data.rounds.length
                            ? "plan"
                            : e.data.draft.answers.length
                              ? "score"
                              : "triage",
                          e,
                        )
                      }
                    >
                      <span>
                        <strong>
                          {e.name} {e.data.site ? " · " + e.data.site : ""}
                        </strong>
                        <small>
                          {e.data.lead} · {dateLabel(e.data.date)} ·{" "}
                          {e.data.selected
                            .map(
                              (id) =>
                                catalogue.find((c) => c.id === id)?.title ?? id,
                            )
                            .join(", ") || "Referral only"}
                        </small>
                      </span>
                      <span>
                        {stateLabel(e.data)}
                        {e.data.reviewDate && (
                          <small>Review {dateLabel(e.data.reviewDate)}</small>
                        )}
                      </span>
                      <ArrowRight size={18} />
                    </button>
                  ))}
                </div>
                {!!entries.length && clearTrial && (
                  <button
                    className="dx-clear"
                    onClick={() => {
                      if (
                        confirm(
                          "Erase all saved trial cases from this browser? This cannot be undone.",
                        )
                      )
                        clearTrial();
                    }}
                  >
                    Clear trial data
                  </button>
                )}
              </>
            )}
            {view === "trends" && <Trends entries={entries} />}
          </div>
        </fieldset>
      </div>
    </CatalogueContext.Provider>
  );
}
function Trends({ entries }: { entries: Entry[] }) {
  const { catalogue } = useCatalogue();
  const data = entries
    .map((e) => e.data)
    .filter((d) => !d.referral && d.selected.length);
  const rows = catalogue
    .map((c) => {
      const cases = data.filter((d) => d.selected.includes(c.id));
      const scored = cases.filter((d) => d.rounds.length);
      const paired = scored.filter((d) => d.rounds.length > 1);
      return { c, n: cases.length, scored, paired };
    })
    .filter((r) => r.n)
    .sort((a, b) => b.n - a.n);
  return (
    <>
      <div className="dx-heading">
        <div className="dx-kicker">MICM · Trends</div>
        <h1>Challenges raised</h1>
        <p>
          {data.length} saved cases with challenges. Each case counts once per
          challenge. Reviews do not add to demand.
        </p>
      </div>
      <section className="dx-panel">
        {!rows.length ? (
          <p>Save a pre-diagnostic to see challenge trends.</p>
        ) : (
          <div className="dx-scroll">
            <table>
              <thead>
                <tr>
                  <th>Challenge</th>
                  <th>Cases</th>
                  <th>Baselines</th>
                  <th>Avg. baseline</th>
                  <th>Reviewed</th>
                  <th>Avg. change</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ c, n, scored, paired }) => (
                  <tr key={c.id}>
                    <td>
                      {c.id} · {c.title}
                    </td>
                    <td data-label="Cases">
                      {n}
                      <progress value={n} max={data.length} />
                    </td>
                    <td data-label="Baselines">{scored.length}</td>
                    <td data-label="Avg. baseline">
                      {scored.length
                        ? fmt(
                            scored.reduce(
                              (s, d) => s + average(c, d.rounds[0])!,
                              0,
                            ) / scored.length,
                          )
                        : "—"}
                    </td>
                    <td data-label="Reviewed">{paired.length}</td>
                    <td data-label="Avg. change">
                      {paired.length
                        ? signed(
                            paired.reduce(
                              (s, d) =>
                                s + change(c, d.rounds.at(-1)!, d.rounds[0]),
                              0,
                            ) / paired.length,
                          )
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p>
          Baseline averages give each scored case equal weight. Change compares
          the latest review with that case’s own baseline and includes only
          reviewed cases.
        </p>
      </section>
    </>
  );
}
