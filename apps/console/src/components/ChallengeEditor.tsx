import { useId, useState } from "react";
import type { ChallengeType, EditChallenge } from "../model.ts";
import { blankChallenge, isRtl, languageName } from "../model.ts";
import { LocalizedField } from "./LocalizedField.tsx";

interface Props {
  challenge: EditChallenge | null;
  languages: readonly string[];
  update: (fn: (challenge: EditChallenge) => void) => void;
  setChallenge: (challenge: EditChallenge | null) => void;
}

export function ChallengeEditor({ challenge, languages, update, setChallenge }: Props) {
  const id = useId();
  const tooManyForSingle = challenge?.type === "multi_choice" && challenge.options.length > 6;

  function changeType(type: ChallengeType | "none") {
    if (type === "none") {
      if (
        window.confirm(
          "Remove this riddle? The question, answers, hints and points will be cleared.",
        )
      ) {
        setChallenge(null);
      }
      return;
    }
    // Both choice formats share the same options, identifiers and shuffle setting.
    if (challenge?.type === "choice" && type === "multi_choice") {
      const { correctOptionId, ...rest } = challenge;
      setChallenge({ ...rest, type, correctOptionIds: [correctOptionId] });
      return;
    }
    if (challenge?.type === "multi_choice" && type === "choice") {
      if (tooManyForSingle) return;
      const { correctOptionIds, ...rest } = challenge;
      if (
        correctOptionIds.length > 1 &&
        !window.confirm(
          "Keep only the first correct answer? You can select another after switching.",
        )
      )
        return;
      // An unfinished multiple choice riddle may have no selection. Use the same
      // first-option default as a new single choice riddle in that case.
      setChallenge({
        ...rest,
        type,
        correctOptionId: correctOptionIds[0] ?? rest.options[0]?.id ?? "",
      });
      return;
    }
    if (
      challenge &&
      !window.confirm(
        "Change the riddle type? This replaces the answers and their settings. The question, hints and points will stay.",
      )
    )
      return;
    const next = blankChallenge(type) as unknown as EditChallenge;
    if (challenge) next.prompt = challenge.prompt;
    setChallenge(next);
  }

  return (
    <div>
      <div className="field">
        <label htmlFor={id}>Riddle type</label>
        <select
          id={id}
          value={challenge?.type ?? "none"}
          onChange={(e) => changeType(e.target.value as ChallengeType | "none")}
        >
          <option value="none">No riddle · information only</option>
          <option value="number">Number</option>
          <option value="text">Text</option>
          <option value="choice" disabled={tooManyForSingle}>
            Single choice
          </option>
          <option value="multi_choice">Multiple choice</option>
        </select>
        {tooManyForSingle ? (
          <p className="small muted">Reduce the options to six to use single choice.</p>
        ) : null}
      </div>

      {challenge ? (
        <>
          <LocalizedField
            label="Question"
            value={challenge.prompt}
            languages={languages}
            onChange={(lang, text) => update((c) => void (c.prompt[lang] = text))}
            multiline
          />

          {challenge.type === "number" ? (
            <div className="row">
              <div className="field">
                <label htmlFor={id + "-answer"}>Answer</label>
                <input
                  id={id + "-answer"}
                  type="number"
                  step="any"
                  value={challenge.answer}
                  onChange={(e) => {
                    const answer = Number(e.target.value);
                    update((c) => {
                      if (c.type === "number") c.answer = answer;
                    });
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor={id + "-tolerance"}>
                  Tolerance {challenge.tolerance?.kind === "percent" ? "(%)" : "(±)"}
                </label>
                <input
                  id={id + "-tolerance"}
                  type="number"
                  step="any"
                  min={0}
                  value={challenge.tolerance?.value ?? 0}
                  onChange={(e) => {
                    const value = Math.max(0, Number(e.target.value));
                    update((c) => {
                      if (c.type === "number")
                        c.tolerance = { kind: c.tolerance?.kind ?? "absolute", value };
                    });
                  }}
                />
              </div>
            </div>
          ) : null}

          {challenge.type === "text" ? (
            <>
              <div className="station-answers">
                {languages.map((lang) => (
                  <TextAnswers
                    key={lang}
                    language={lang}
                    answers={challenge.accepted[lang] ?? []}
                    onChange={(answers) =>
                      update((c) => {
                        if (c.type === "text") c.accepted[lang] = answers;
                      })
                    }
                  />
                ))}
              </div>
              <label className="actions">
                <input
                  type="checkbox"
                  checked={challenge.closeMatch ?? true}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    update((c) => {
                      if (c.type === "text") c.closeMatch = checked;
                    });
                  }}
                />
                Accept small typos
              </label>
            </>
          ) : null}

          {challenge.type === "choice" || challenge.type === "multi_choice" ? (
            <ChoiceEditor challenge={challenge} languages={languages} update={update} />
          ) : null}
        </>
      ) : (
        <p className="muted small">
          Pick a type to write a riddle. With no riddle, players read the story and move on without
          earning points.
        </p>
      )}
    </div>
  );
}

/** Keep spaces and newlines while typing. Save the answer list on every edit, including before navigation. */
function TextAnswers({
  language,
  answers,
  onChange,
}: {
  language: string;
  answers: readonly string[];
  onChange: (answers: string[]) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>Accepted answers · {languageName(language)}</label>
      <textarea
        id={id}
        lang={language}
        dir={isRtl(language) ? "rtl" : "ltr"}
        rows={3}
        aria-describedby={id + "-help"}
        value={draft ?? answers.join("\n")}
        onChange={(e) => {
          const text = e.target.value;
          setDraft(text);
          onChange(
            text
              .split("\n")
              .map((answer) => answer.trim())
              .filter(Boolean),
          );
        }}
        onBlur={() => setDraft(null)}
      />
      <span className="small muted" id={id + "-help"}>
        One answer per line
      </span>
    </div>
  );
}

function ChoiceEditor({
  challenge,
  languages,
  update,
}: {
  challenge: Extract<EditChallenge, { type: "choice" | "multi_choice" }>;
  languages: readonly string[];
  update: (fn: (challenge: EditChallenge) => void) => void;
}) {
  const multi = challenge.type === "multi_choice";
  const group = useId();
  const maxOptions = multi ? 8 : 6;
  const isCorrect = (id: string) =>
    challenge.type === "multi_choice"
      ? challenge.correctOptionIds.includes(id)
      : challenge.correctOptionId === id;

  const toggleCorrect = (id: string) =>
    update((c) => {
      if (c.type === "choice") c.correctOptionId = id;
      else if (c.type === "multi_choice")
        c.correctOptionIds = c.correctOptionIds.includes(id)
          ? c.correctOptionIds.filter((x) => x !== id)
          : [...c.correctOptionIds, id];
    });

  return (
    <div className="stack">
      <p className="muted small">
        {multi ? "Mark all correct answers." : "Mark one correct answer."} Add up to {maxOptions}{" "}
        options.
      </p>
      {challenge.options.map((option, i) => (
        <div className="station-item" key={option.id}>
          <div className="station-item-bar">
            <label className="actions">
              <input
                name={group}
                aria-label={`Option ${i + 1} is correct`}
                type={multi ? "checkbox" : "radio"}
                checked={isCorrect(option.id)}
                onChange={() => toggleCorrect(option.id)}
              />
              Correct answer
            </label>
            <button
              type="button"
              className="small ghost"
              aria-label={`Remove option ${i + 1}`}
              disabled={challenge.options.length <= 2}
              onClick={() =>
                update((c) => {
                  if (c.type !== "choice" && c.type !== "multi_choice") return;
                  c.options = c.options.filter((o) => o.id !== option.id);
                  if (c.type === "choice" && c.correctOptionId === option.id)
                    c.correctOptionId = c.options[0]?.id ?? "";
                  if (c.type === "multi_choice")
                    c.correctOptionIds = c.correctOptionIds.filter((x) => x !== option.id);
                })
              }
            >
              Remove
            </button>
          </div>
          <LocalizedField
            label={`Option ${i + 1}`}
            value={option.text}
            languages={languages}
            onChange={(lang, text) =>
              update((c) => {
                if (c.type !== "choice" && c.type !== "multi_choice") return;
                const target = c.options.find((o) => o.id === option.id);
                if (target) target.text[lang] = text;
              })
            }
          />
        </div>
      ))}
      <div className="actions">
        <button
          type="button"
          className="small"
          disabled={challenge.options.length >= maxOptions}
          onClick={() =>
            update((c) => {
              if (c.type !== "choice" && c.type !== "multi_choice") return;
              const id = nextOptionId(c.options.map((o) => o.id));
              c.options = [...c.options, { id, text: { he: "", en: "" } }];
            })
          }
        >
          Add option
        </button>
        <label className="actions" style={{ marginInlineStart: 8 }}>
          <input
            type="checkbox"
            checked={challenge.shuffle ?? true}
            onChange={(e) => {
              const shuffle = e.target.checked;
              update((c) => {
                if (c.type === "choice" || c.type === "multi_choice") c.shuffle = shuffle;
              });
            }}
          />
          Shuffle order
        </label>
      </div>
    </div>
  );
}

function nextOptionId(existing: string[]): string {
  for (let i = 0; i < 26; i++) {
    const id = String.fromCharCode(97 + i);
    if (!existing.includes(id)) return id;
  }
  return `opt-${existing.length + 1}`;
}
