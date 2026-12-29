import { useCatalogue } from "./model";
import { useState } from "react";
import { Printer, Plus, RefreshCw } from "lucide-react";
import {
  answerFor,
  average,
  fmt,
  signed,
  change,
  dateLabel,
  type RecordData,
  type Action,
} from "./model";
export function Results({
  d,
  patch,
  save,
  review,
}: {
  d: RecordData;
  patch: (v: Partial<RecordData>) => void;
  save: () => Promise<boolean>;
  review: () => void;
}) {
  const { scope } = useCatalogue();
  const [edit, setEdit] = useState<number | null>(null);
  const base = d.rounds[0],
    latest = d.rounds.at(-1)!;
  const choices = scope(d.selected);
  async function savePlan() {
    if (await save()) setEdit(null);
  }
  function action(i: number, v: Partial<Action>) {
    patch({ actions: d.actions.map((a, j) => (j === i ? { ...a, ...v } : a)) });
  }
  return (
    <>
      <div className="dx-between dx-heading">
        <div>
          <div className="dx-kicker">
            Improvement plan · {d.rounds.length - 1}{" "}
            {d.rounds.length === 2 ? "review" : "reviews"}
          </div>
          <h1>Progress by challenge</h1>
          <p>
            Baseline recorded {dateLabel(base.date)} by {base.assessor}
            {base !== latest
              ? " · Latest review " + dateLabel(latest.date)
              : ""}
          </p>
        </div>
        <div className="dx-flex dx-controls">
          <button disabled={edit !== null} onClick={() => window.print()}>
            <Printer size={16} />
            Print
          </button>
          <button
            disabled={edit !== null || d.rounds.length >= 50}
            className="dx-primary"
            onClick={review}
          >
            <RefreshCw size={15} />
            {d.draft.answers.length ? "Resume review" : "Start review"}
          </button>
        </div>
      </div>
      <section className="dx-panel">
        <div className="dx-scroll">
          <table>
            <thead>
              <tr>
                <th>Challenge</th>
                <th>Baseline</th>
                <th>Latest</th>
                <th>Change</th>
                <th>Target</th>
                <th>Gap</th>
              </tr>
            </thead>
            <tbody>
              {choices.map((c) => {
                const delta = change(c, latest, base),
                  current = average(c, latest)!,
                  target = average(c, base, "target");
                const all = c.questions.every((q) => {
                  const a = answerFor(base, q.id)!;
                  return a.excluded || a.target !== undefined;
                });
                return (
                  <tr key={c.id}>
                    <td>
                      <span className="dx-tag">{c.id}</span>
                      <br />
                      {c.title}
                    </td>
                    <td data-label="Baseline">{fmt(average(c, base))}</td>
                    <td data-label="Latest">
                      <b>{fmt(current)}</b>
                      <progress value={current} max={4} />
                    </td>
                    <td
                      data-label="Change"
                      className={
                        delta > 0 ? "dx-gain" : delta < 0 ? "dx-loss" : ""
                      }
                    >
                      {base === latest ? "—" : signed(delta)}
                    </td>
                    <td data-label="Target">{all ? fmt(target) : "—"}</td>
                    <td data-label="Gap">
                      {all ? fmt(target! - current) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p>
          Scores are averages out of 4, excluding inapplicable questions. Change
          is measured from baseline. Gap is target minus latest, shown when
          every scored question has a target.
        </p>
        <details>
          <summary>Contact &amp; business priorities</summary>
          <p>
            {dateLabel(d.date)} · {d.lead}
            {d.contact && " · " + d.contact}
          </p>
          <p>{d.notes}</p>
        </details>
      </section>
      <section className="dx-panel">
        <div className="dx-between">
          <h2>Improvement actions</h2>
          <button
            className="dx-controls"
            disabled={edit !== null || d.actions.length >= 100}
            onClick={() => {
              setEdit(d.actions.length);
              patch({
                actions: [
                  ...d.actions,
                  {
                    challenge: choices[0].id,
                    route: "MICM training",
                    step: "",
                    owner: "",
                    due: "",
                    status: "Not started",
                  },
                ],
              });
            }}
          >
            <Plus size={16} />
            Add action
          </button>
        </div>
        {!d.actions.length && (
          <p>
            Agree a next step with the client and record who will take it
            forward.
          </p>
        )}
        {d.actions.map((a, i) => (
          <div className="dx-action" key={i}>
            {i === edit ? (
              <>
                <div className="dx-pair">
                  <label>
                    Challenge
                    <select
                      value={a.challenge}
                      onChange={(e) => action(i, { challenge: e.target.value })}
                    >
                      {choices.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.id} · {c.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Support route
                    <select
                      value={a.route}
                      onChange={(e) =>
                        action(i, { route: e.target.value as Action["route"] })
                      }
                    >
                      {["MICM training", "Trials project", "Consultancy"].map(
                        (x) => (
                          <option key={x}>{x}</option>
                        ),
                      )}
                    </select>
                  </label>
                </div>
                <label>
                  Agreed next step
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={a.step}
                    onChange={(e) => action(i, { step: e.target.value })}
                  />
                </label>
                <div className="dx-flex">
                  <label>
                    Owner
                    <input
                      value={a.owner}
                      maxLength={120}
                      onChange={(e) => action(i, { owner: e.target.value })}
                    />
                  </label>
                  <label>
                    Due date
                    <input
                      type="date"
                      value={a.due}
                      onChange={(e) => action(i, { due: e.target.value })}
                    />
                  </label>
                  <label>
                    Status
                    <select
                      value={a.status}
                      onChange={(e) =>
                        action(i, {
                          status: e.target.value as Action["status"],
                        })
                      }
                    >
                      {["Not started", "In progress", "Complete"].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="dx-between">
                  <button
                    onClick={() => {
                      if (!a.step || confirm("Remove this action?")) {
                        setEdit(null);
                        patch({ actions: d.actions.filter((_, j) => i !== j) });
                      }
                    }}
                  >
                    Remove
                  </button>
                  <button
                    disabled={!a.step.trim()}
                    className="dx-primary"
                    onClick={savePlan}
                  >
                    Save action
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="dx-between">
                  <b>
                    {a.challenge} · {a.route} · {a.status}
                  </b>
                  <button
                    className="dx-controls"
                    disabled={edit !== null}
                    onClick={() => setEdit(i)}
                  >
                    Edit action
                  </button>
                </div>
                <p>{a.step}</p>
                <p>
                  {a.owner || "Unassigned"} · Due {dateLabel(a.due)}
                </p>
              </>
            )}
          </div>
        ))}
        <div className="dx-between">
          <label>
            Next review
            <input
              type="date"
              value={d.reviewDate}
              onChange={(e) => patch({ reviewDate: e.target.value })}
            />
          </label>
          <button className="dx-primary dx-controls" onClick={savePlan}>
            Save plan
          </button>
        </div>
      </section>
      <section className="dx-panel">
        <h2>Score history</h2>
        {d.rounds.map((r, i) => (
          <details key={i}>
            <summary>
              {i ? "Review " + i : "Baseline"} · {dateLabel(r.date)} ·{" "}
              {r.assessor}
            </summary>
            {choices.map((c) => (
              <div className="dx-history" key={c.id}>
                <h3>
                  {c.id} · {c.title} · {fmt(average(c, r))} / 4
                </h3>
                {c.questions.map((q) => {
                  const a = answerFor(r, q.id);
                  return (
                    <div key={q.id}>
                      <strong>
                        {q.id} · {q.title}
                      </strong>
                      <p>
                        {a?.score
                          ? "Score " +
                            a.score +
                            " / 4 · Target " +
                            (a.target ?? "—") +
                            "　" +
                            q.levels[a.score - 1]
                          : "Not applicable"}
                      </p>
                      {a?.evidence && <p>{a.evidence}</p>}
                    </div>
                  );
                })}
              </div>
            ))}
          </details>
        ))}
      </section>
    </>
  );
}
