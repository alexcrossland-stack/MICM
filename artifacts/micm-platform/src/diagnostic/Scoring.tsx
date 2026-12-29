import { useCatalogue } from "./model";
import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, LockKeyhole } from "lucide-react";
import {
  type RecordData,
  type Round,
  type Answer,
  answerFor,
  dateLabel,
} from "./model";
const labels = [
  "Ad-hoc / Reactive",
  "Emerging / Repeatable",
  "Defined / Standardised",
  "Managed / Optimised",
];
export function Scoring({
  d,
  update,
  back,
  save,
  finish,
}: {
  d: RecordData;
  update: (r: Round) => void;
  back: () => void;
  save: () => void;
  finish: () => void;
}) {
  const { questions, scope } = useCatalogue();
  const base = d.rounds[0],
    r = d.draft;
  const list = questions(d.selected).filter(
    (q) => !base || !answerFor(base, q.id)?.excluded,
  );
  const done = (id: string) => {
    const a = answerFor(r, id);
    return a?.excluded || a?.score !== undefined;
  };
  const first = list.findIndex((q) => !done(q.id));
  const [index, setIndex] = useState(() => Math.max(first, 0));
  const q = list[index],
    c = scope(d.selected).find((x) => x.questions.includes(q))!;
  const b = base && answerFor(base, q.id);
  const a: Answer = answerFor(r, q.id) ?? {
    question: q.id,
    excluded: false,
    evidence: "",
    target: b?.target,
  };
  function answer(v: Partial<Answer>) {
    update({
      ...r,
      answers: [
        ...r.answers.filter((x) => x.question !== q.id),
        { ...a, ...v },
      ],
    });
  }
  const count = list.filter((x) => done(x.id)).length;
  const excluded =
    !d.rounds.length &&
    scope(d.selected).find((ch) =>
      ch.questions.every((item) => answerFor(r, item.id)?.excluded),
    );
  function go(i: number) {
    setIndex(i);
    document.querySelector(".dx-heading")?.scrollIntoView({ block: "start" });
  }
  return (
    <>
      <div className="dx-between dx-heading">
        <div>
          <div className="dx-kicker">
            Stage 2 · {base ? "Progress review" : "Focused diagnostic"}
          </div>
          <h1>{c.title}</h1>
          <p>
            {c.id} · {c.pillar}
          </p>
        </div>
        <button onClick={back}>
          <ArrowLeft size={15} />
          {base ? "Back to plan" : "Edit triage"}
        </button>
      </div>
      <div className="dx-layout">
        <div className="dx-side">
          <section className="dx-panel">
            <h3>{base ? "Review " + d.rounds.length : "Baseline"} details</h3>
            <label>
              Assessor
              <input
                value={r.assessor}
                maxLength={120}
                onChange={(e) => update({ ...r, assessor: e.target.value })}
              />
            </label>
            <label>
              Assessment date
              <input
                value={r.date}
                type="date"
                min={d.rounds.at(-1)?.date ?? d.date}
                onChange={(e) => update({ ...r, date: e.target.value })}
              />
            </label>
            <div className="dx-between">
              <b>Progress</b>
              {count} / {list.length}
            </div>
            <progress
              aria-label="Questions answered"
              value={count}
              max={list.length}
            />
            {scope(d.selected).map((ch) => (
              <div key={ch.id}>
                <b>
                  {ch.id} · {ch.title}
                </b>
                <div className="dx-numbers">
                  {ch.questions.map((item) => {
                    const i = list.indexOf(item);
                    return i < 0 ? null : (
                      <button
                        key={i}
                        aria-label={"Question " + (i + 1)}
                        className={done(item.id) ? "done" : ""}
                        aria-current={index === i}
                        onClick={() => go(i)}
                      >
                        {i + 1}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <button onClick={save}>Save draft</button>
          </section>
        </div>
        <section className="dx-panel dx-criterion">
          <div className="dx-between">
            <span className="dx-kicker">
              Question {index + 1} of {list.length} · {q.id}
            </span>
            {!base && (
              <label className="dx-flex">
                <input
                  type="checkbox"
                  checked={a.excluded}
                  onChange={(e) =>
                    answer({
                      excluded: e.target.checked,
                      score: undefined,
                      target: undefined,
                    })
                  }
                />
                Not applicable
              </label>
            )}
          </div>
          <h2>{q.title}</h2>
          <p>
            <b>Evidence to look for</b>　{q.focus}
          </p>
          {b && (
            <div className="dx-info">
              Baseline on {dateLabel(base.date)} · {b.score} / 4　 Target ·{" "}
              {b.target ?? "—"}
              {b.evidence && <p>{b.evidence}</p>}
            </div>
          )}
          {!a.excluded && (
            <>
              <h3>Choose the closest description</h3>
              <div className="dx-stack">
                {q.levels.map((l, i) => (
                  <button
                    key={l}
                    className="dx-level"
                    aria-pressed={a.score === i + 1}
                    onClick={() => answer({ score: i + 1 })}
                  >
                    <b>{i + 1}</b>
                    <span>
                      <strong>{labels[i]}</strong>
                      {l}
                    </span>
                    {a.score === i + 1 && <Check size={18} />}
                  </button>
                ))}
              </div>
              {!base && (
                <label>
                  Target maturity (optional)
                  <select
                    value={a.target ?? ""}
                    onChange={(e) =>
                      answer({ target: Number(e.target.value) || undefined })
                    }
                  >
                    <option value="">No target agreed</option>
                    {labels.map((l, i) => (
                      <option key={l} value={i + 1}>
                        {i + 1} · {l}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
          <label>
            Assessor notes &amp; evidence
            <textarea
              rows={3}
              maxLength={1000}
              value={a.evidence}
              onChange={(e) => answer({ evidence: e.target.value })}
              placeholder="Record what you observed or why this does not apply."
            />
          </label>
          <div className="dx-between">
            <button disabled={!index} onClick={() => go(index - 1)}>
              Previous
            </button>
            {index < list.length - 1 ? (
              <button className="dx-primary" onClick={() => go(index + 1)}>
                Next question <ArrowRight size={16} />
              </button>
            ) : first !== -1 && first !== index ? (
              <button onClick={() => go(first)}>Go to unanswered</button>
            ) : null}
          </div>
          {excluded && (
            <div className="dx-error" role="alert">
              Score at least one question for {excluded.id} or remove this
              challenge in triage.
              {excluded !== c && (
                <button onClick={() => go(list.indexOf(excluded.questions[0]))}>
                  Return to {excluded.id}
                </button>
              )}
            </div>
          )}
          {first === -1 && !excluded && (
            <div className="dx-info">
              <p>
                Recording locks these scores and evidence. Future reviews use
                the same questions and targets.
              </p>
              <button className="dx-primary" onClick={finish}>
                <LockKeyhole size={15} />
                Record {base ? "review" : "baseline"}
              </button>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
