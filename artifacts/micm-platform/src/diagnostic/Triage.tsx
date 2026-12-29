import { useCatalogue } from "./model";
import { useState } from "react";
import { Check, Search, ArrowRight, Clock3, X } from "lucide-react";
import { type RecordData, type Company } from "./model";

type Props = {
  d: RecordData;
  patch: (v: Partial<RecordData>) => void;
  companies?: Company[];
  name: string;
  rename: (s: string) => void;
  save: (next: boolean) => void;
};
export function Triage({ d, patch, companies, name, rename, save }: Props) {
  const { catalogue, questions, scope } = useCatalogue();
  const [search, setSearch] = useState(""),
    [theme, setTheme] = useState("");
  const [expanded, setExpanded] = useState(
    !!(d.referral || d.site || d.contact || d.notes),
  );
  const shown = catalogue.filter(
    (c) =>
      (!theme || theme === c.theme) &&
      [
        c.title,
        c.theme,
        c.id,
        c.focus,
        c.pillar,
        ...c.questions.map((q) => q.title),
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase().trim()),
  );
  const count = d.selected.length;
  const total = questions(d.selected).length;
  function select(id: string) {
    const removing = d.selected.includes(id);
    const selected = removing
      ? d.selected.filter((x) => x !== id)
      : [...d.selected, id];
    const ids = new Set(questions(selected).map((q) => q.id));
    const answers = d.draft.answers.filter((a) => ids.has(a.question));
    if (
      answers.length !== d.draft.answers.length &&
      !confirm("Remove this challenge and its draft answers?")
    )
      return;
    patch({ selected, draft: { ...d.draft, answers } });
  }
  const lead = (
    <section className="dx-panel dx-intake">
      <div className="dx-fields">
        {companies ? (
          <label>
            Organisation
            <select
              disabled={!!d.revision}
              value={d.companyId}
              onChange={(e) => patch({ companyId: Number(e.target.value) })}
            >
              <option value={0}>Select an active company</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            Organisation
            <input
              placeholder="Company name"
              disabled={!!d.revision}
              maxLength={180}
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
          </label>
        )}

        <label>
          MICM lead
          <input
            placeholder="Team member"
            maxLength={120}
            value={d.lead}
            onChange={(e) => patch({ lead: e.target.value })}
          />
        </label>
        <label>
          Contact date
          <input
            type="date"
            value={d.date}
            onChange={(e) => patch({ date: e.target.value })}
          />
        </label>
      </div>
      <div className="dx-between">
        <button
          className="dx-plain"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Hide" : "Show"} site, contact &amp; priorities
        </button>
        <label className="dx-flex">
          <input
            type="checkbox"
            checked={d.referral}
            onChange={(e) => {
              if (
                e.target.checked &&
                count &&
                !confirm(
                  "Clear selected challenges and any draft scores to record a referral only?",
                )
              )
                return;
              if (e.target.checked) setExpanded(true);
              patch({
                referral: e.target.checked,
                selected: [],
                draft: { ...d.draft, answers: [] },
              });
            }}
          />
          Refer to the MICM lead without scoring
        </label>
      </div>
      {expanded && (
        <div className="dx-stack">
          <div className="dx-pair">
            <label>
              Site
              <input
                placeholder="Optional"
                maxLength={180}
                value={d.site}
                onChange={(e) => patch({ site: e.target.value })}
              />
            </label>
            <label>
              Client contact
              <input
                placeholder="Optional"
                maxLength={180}
                value={d.contact}
                onChange={(e) => patch({ contact: e.target.value })}
              />
            </label>
          </div>
          <label>
            Business priorities
            <textarea
              rows={3}
              value={d.notes}
              maxLength={2000}
              placeholder="What is getting in the way? What would a good outcome look like?"
              onChange={(e) => patch({ notes: e.target.value })}
            />
          </label>
        </div>
      )}
    </section>
  );
  return (
    <>
      <div className="dx-between dx-heading">
        <div>
          <div className="dx-kicker">Stage 1 · Triage</div>
          <h1>Pre-diagnostic</h1>
          <p>
            Record the first contact and select up to five challenges to focus
            the assessment.
          </p>
        </div>
        <span className="dx-time">
          <Clock3 size={16} />
          15–30 min call
        </span>
      </div>
      {lead}
      <div className={d.referral ? "dx-referral" : "dx-layout"}>
        <div className="dx-side">
          <section className="dx-panel dx-summary">
            {d.referral ? (
              <>
                <h3>Referral only</h3>
                <p>
                  Record the handover in business priorities, including the next
                  step for the MICM lead.
                </p>
              </>
            ) : (
              <>
                <div className="dx-between">
                  <h3>Selected challenges</h3>
                  <b aria-live="polite">{count} / 5</b>
                </div>
                <div className="dx-slots">
                  {[0, 1, 2, 3, 4].map((n) => (
                    <i key={n} className={n < count ? "filled" : ""} />
                  ))}
                </div>
                <div className="dx-chosen">
                  {scope(d.selected).map((c) => (
                    <button
                      key={c.id}
                      className="dx-remove"
                      aria-label={"Remove " + c.title}
                      onClick={() => select(c.id)}
                    >
                      <span>{c.title}</span>
                      <small>{c.id}</small>
                      <X size={14} />
                    </button>
                  ))}
                </div>
                <p>
                  {count === 5 ? "Limit reached. Remove one to switch. " : ""}
                  {total} {total === 1 ? "question" : "questions"} in scope
                </p>
              </>
            )}
            <button
              className="dx-primary"
              disabled={!d.referral && !count}
              onClick={() => save(true)}
            >
              {d.referral ? "Save referral" : "Start diagnostic"}{" "}
              <ArrowRight size={17} />
            </button>
            {!d.referral && (
              <button className="dx-plain" onClick={() => save(false)}>
                Save pre-diagnostic
              </button>
            )}
          </section>
        </div>
        {!d.referral && (
          <div className="dx-picker">
            <div className="dx-filters">
              <div className="dx-search">
                <Search size={17} />
                <input
                  type="search"
                  aria-label="Find a challenge"
                  placeholder="Search challenges or symptoms"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <select
                aria-label="Filter by theme"
                value={theme}
                onChange={(e) => setTheme(e.target.value)}
              >
                <option value="">All themes</option>
                {[...new Set(catalogue.map((c) => c.theme))].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </div>
            <div className="dx-between dx-count">
              <b>
                {shown.length} {shown.length === 1 ? "challenge" : "challenges"}
              </b>
              {(search || theme) && (
                <button
                  className="dx-plain"
                  onClick={() => {
                    setSearch("");
                    setTheme("");
                  }}
                >
                  Clear filters
                </button>
              )}
            </div>
            <div className="dx-grid">
              {shown.map((c) => {
                const on = d.selected.includes(c.id);
                return (
                  <button
                    key={c.id}
                    className="dx-option"
                    aria-pressed={on}
                    disabled={!on && count >= 5}
                    onClick={() => select(c.id)}
                  >
                    <span className="dx-between">
                      <span className="dx-tag">
                        {c.id} · {c.theme}
                      </span>
                      <span className="dx-tick">
                        {on && <Check size={15} />}
                      </span>
                    </span>
                    <strong>{c.title}</strong>
                    <span className="dx-focus">{c.focus}</span>
                    <span className="dx-small">
                      {c.questions.length}{" "}
                      {c.questions.length === 1 ? "question" : "questions"}
                    </span>
                  </button>
                );
              })}
            </div>
            {!shown.length && <p>No matches. Try another term or theme.</p>}
          </div>
        )}
      </div>
    </>
  );
}
