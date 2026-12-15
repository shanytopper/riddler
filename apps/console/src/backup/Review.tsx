import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.ts";
import type { FieldWalk } from "../walk/model.ts";
import { hasWalk } from "../walk/storage.ts";
import {
  defaultChoice,
  forImport,
  latest,
  stationCount,
  trailName,
  type Choice,
  type TrailArchive,
} from "./archive.ts";
import { restoreWalk } from "./walkFile.ts";

export type Preview = { archive: TrailArchive } | { walk: FieldWalk };
export interface ResultLink {
  to: string;
  name: string;
}

export function Review({
  preview,
  cancel,
  done,
}: {
  preview: Preview;
  cancel: () => void;
  done: (links: ResultLink[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const archive = "archive" in preview ? preview.archive : null;
  const [choices, setChoices] = useState<Choice[]>(() => archive?.trails.map(defaultChoice) ?? []);
  const count = choices.filter((c) => c !== "skip").length;
  const occupied = !archive && hasWalk();

  function choose(index: number, value: Choice) {
    setChoices((old) => old.map((choice, i) => (index === i ? value : choice)));
    setError("");
  }

  async function accept() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if ("walk" in preview) {
        restoreWalk(preview.walk);
        done([{ to: "/walk", name: preview.walk.name || "Unnamed walk" }]);
      } else {
        const selected = forImport(preview.archive, choices);
        const result = await api.importTrails(selected);
        done(
          result.tracks.map(({ trackId }, i) => ({
            to: `/tracks/${encodeURIComponent(trackId)}`,
            name: trailName(latest(selected.trails[i]!)),
          })),
        );
      }
    } catch (e) {
      setError(
        api.isApiError(e) && e.status === 401
          ? "Sign in again to import trails."
          : e instanceof TypeError
            ? "Connection lost. Check Tracks for new drafts before trying again."
            : e instanceof Error
              ? e.message
              : "Could not import this file.",
      );
      setBusy(false);
    }
  }

  return (
    <section className="card backup-review">
      {archive ? (
        <>
          <h2>Choose trails to import</h2>
          <p className="muted small">Saved {new Date(archive.exportedAt).toLocaleString()}</p>
          <p>
            Each selection creates a new private draft. Your existing trails and live versions stay
            as they are.
          </p>
          {archive.trails.length > 1 && (
            <button
              className="ghost"
              disabled={busy}
              onClick={() =>
                setChoices(
                  archive.trails.map((entry, i) =>
                    count === archive.trails.length
                      ? "skip"
                      : choices[i] === "skip"
                        ? defaultChoice(entry)
                        : choices[i]!,
                  ),
                )
              }
            >
              {count === archive.trails.length ? "Deselect all" : "Select all"}
            </button>
          )}
          {archive.trails.map((entry, i) => {
            const choice = choices[i]!;
            const doc = choice === "published" ? entry.published! : latest(entry);
            const stations = stationCount(doc);
            return (
              <div className="backup-line backup-row" key={doc.trackId}>
                <label>
                  <input
                    type="checkbox"
                    checked={choice !== "skip"}
                    disabled={busy}
                    onChange={(e) =>
                      choose(i, e.currentTarget.checked ? defaultChoice(entry) : "skip")
                    }
                  />
                  <span>
                    <bdi>{trailName(doc)}</bdi>
                    <small>
                      {stations} station{stations === 1 ? "" : "s"} ·{" "}
                      {doc === entry.published
                        ? "Published v" + entry.publishedVersion
                        : "Saved draft"}
                    </small>
                  </span>
                </label>
                {entry.draft && entry.published && (
                  <select
                    aria-label={`Version of ${trailName(doc)}`}
                    value={choice === "skip" ? defaultChoice(entry) : choice}
                    disabled={busy || choice === "skip"}
                    onChange={(e) => choose(i, e.currentTarget.value as Choice)}
                  >
                    <option value="draft">Saved draft</option>
                    <option value="published">Published v{entry.publishedVersion}</option>
                  </select>
                )}
              </div>
            );
          })}
          {archive.trails.some(
            (entry) => entry.draft?.media.length || entry.published?.media.length,
          ) && (
            <p className="banner warn">
              This file has media references. Image files must be restored separately.
            </p>
          )}
        </>
      ) : (
        "walk" in preview && (
          <>
            <h2>Resume an unfinished walk</h2>
            <p>
              <bdi>{preview.walk.name || "Unnamed walk"}</bdi> · {preview.walk.points.length} pins
            </p>
            {occupied ? (
              <p className="banner warn">
                You already have a walk on this device. <Link to="/walk">Finish that walk</Link>{" "}
                before importing another.
              </p>
            ) : (
              <p>
                Keep this walk in this browser. You can add more pins before you save it as a draft.
              </p>
            )}
          </>
        )
      )}
      {error && (
        <div role="alert" className="banner err">
          {error}
        </div>
      )}
      <div className="backup-line backup-actions">
        <button disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy || occupied || (archive !== null && !count)}
          onClick={() => void accept()}
        >
          {busy
            ? "Importing…"
            : archive
              ? `Import ${count} draft${count === 1 ? "" : "s"}`
              : "Import walk"}
        </button>
      </div>
    </section>
  );
}
