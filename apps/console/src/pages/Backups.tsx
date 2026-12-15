import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  downloadFile,
  latest,
  parseArchive,
  stationCount,
  trailName,
  type TrailArchive,
} from "../backup/archive.ts";
import { clearBackups, readBackups } from "../backup/history.ts";
import { Review, type Preview, type ResultLink } from "../backup/Review.tsx";
import type { BackupState } from "../backup/useTrailBackups.ts";
import { exportWalk, parseWalkFile } from "../backup/walkFile.ts";
import { readWalk } from "../walk/storage.ts";
import "./Backups.css";

function dateOf(archive: TrailArchive) {
  return new Date(archive.exportedAt).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  });
}

function localWalk() {
  try {
    return readWalk();
  } catch {
    return undefined;
  }
}

function DeviceCopies({
  backup,
  review,
  download,
}: {
  backup: BackupState;
  review: (preview: Preview) => void;
  download: (archive: TrailArchive) => void;
}) {
  const [copies, setCopies] = useState<TrailArchive[]>([]);
  const [problem, setProblem] = useState("");
  const [clearing, setClearing] = useState(false);
  useEffect(() => {
    let active = true;
    if (!backup.loading && !clearing) {
      void readBackups()
        .then((rows) => {
          if (active) {
            setCopies(rows);
            setProblem("");
          }
        })
        .catch(() => {
          if (active) setProblem("Couldn't read automatic copies on this device.");
        });
    }
    return () => {
      active = false;
    };
  }, [backup.loading, backup.current, backup.paused, clearing]);

  async function toggle() {
    const pause = !backup.paused;
    if (
      pause &&
      !window.confirm(
        "Pause automatic backups and remove the saved copies in this browser? Your downloaded files, unfinished walk and server trails will stay as they are.",
      )
    )
      return;
    setClearing(true);
    setProblem("");
    try {
      backup.pause(pause);
      if (pause) {
        await clearBackups();
        setCopies([]);
      }
    } catch {
      setProblem("Couldn't change browser storage. Check your browser settings.");
    } finally {
      setClearing(false);
    }
  }

  return (
    <section className="card">
      <div className="backup-line">
        <h2>Copies on this device</h2>
        <span
          className={
            backup.paused || backup.problem || problem || backup.loading ? "pill" : "pill ok"
          }
        >
          {backup.paused
            ? "Paused"
            : backup.loading
              ? "Checking…"
              : backup.problem || problem
                ? "Check backups"
                : "Automatic"}
        </span>
      </div>
      <p className="muted small">
        This browser keeps up to seven changes across all saved trails, even after sign-out.
        Clearing site data removes these copies. Download a file to keep elsewhere.
      </p>
      {problem && (
        <div className="banner warn" role="alert">
          {problem}
        </div>
      )}
      {copies.map((copy, i) => (
        <div key={copy.exportedAt + i} className="backup-line backup-row">
          <div>
            <strong>{dateOf(copy)}</strong>
            <small>
              {copy.trails.length} trail{copy.trails.length === 1 ? "" : "s"}
            </small>
          </div>
          <div className="actions">
            <button className="ghost" onClick={() => download(copy)}>
              Download
            </button>
            <button onClick={() => review({ archive: copy })}>Review</button>
          </div>
        </div>
      ))}
      <button className="ghost" disabled={clearing || backup.loading} onClick={() => void toggle()}>
        {backup.paused ? "Resume automatic backups" : "Pause and clear copies"}
      </button>
    </section>
  );
}

export function Backups({ backup }: { backup: BackupState }) {
  const { current, loading, problem } = backup;
  const input = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [created, setCreated] = useState<ResultLink[]>([]);
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState(false);
  const walk = localWalk();

  useEffect(() => {
    title.current?.focus();
    title.current?.scrollIntoView({ block: "start" });
  }, [preview]);

  function review(value: Preview | null) {
    setFileError("");
    setCreated([]);
    setPreview(value);
  }

  async function openFile(file: File) {
    setReading(true);
    setCreated([]);
    setFileError("");
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error("Choose a file smaller than 64 MB.");
      const data: unknown = JSON.parse(await file.text());
      if (data && typeof data === "object" && "format" in data && data.format === "riddles-walk")
        review({ walk: parseWalkFile(data) });
      else review({ archive: parseArchive(data) });
    } catch (e) {
      setFileError(
        e instanceof SyntaxError
          ? "Couldn't read this JSON file. Choose a Riddles backup."
          : e instanceof Error
            ? e.message
            : "Couldn't open that file.",
      );
    } finally {
      setReading(false);
    }
  }

  function download(archive: TrailArchive) {
    try {
      const label = archive.trails.length === 1 ? latest(archive.trails[0]!).slug : "all-trails";
      downloadFile(JSON.stringify(archive), label, archive.exportedAt);
    } catch {
      window.alert("Download failed. Try another browser.");
    }
  }

  function downloadWalk() {
    try {
      const saved = readWalk();
      if (!saved) throw new Error();
      downloadFile(exportWalk(saved), "walk", new Date().toISOString());
    } catch {
      window.alert("Could not download this walk. Reopen it and check your pins.");
    }
  }

  return (
    <div className="wrap backups">
      <Link to="/">← Tracks</Link>
      <h1 ref={title} tabIndex={-1}>
        {preview ? "Review import" : "Backups & import"}
      </h1>
      {preview ? (
        <Review
          preview={preview}
          cancel={() => review(null)}
          done={(links) => {
            setCreated(links);
            setPreview(null);
          }}
        />
      ) : (
        <>
          {created.length > 0 && (
            <div role="status" className="banner ok">
              <strong>
                {created[0]?.to === "/walk"
                  ? "Walk saved in this browser."
                  : `Created ${created.length} private draft${created.length === 1 ? "" : "s"}.`}
              </strong>
              {created.map((link) => (
                <div key={link.to}>
                  <Link to={link.to}>
                    Open <bdi>{link.name}</bdi> →
                  </Link>
                </div>
              ))}
            </div>
          )}
          <section className="card backup-main">
            <div className="backup-line">
              <h2>Saved trails</h2>
              <button className="ghost" disabled={loading} onClick={() => void backup.refresh()}>
                {loading ? "Checking…" : "Refresh"}
              </button>
            </div>
            <p>
              Save a private JSON file with your drafts and current published versions, including
              pins, notes, riddles and answers.
            </p>
            {problem && (
              <div className="banner warn" role="alert">
                {problem}
              </div>
            )}
            <div className="backup-line backup-actions">
              <button
                className="primary"
                disabled={loading || !current?.trails.length}
                onClick={() => current && download(current)}
              >
                Download all trails
              </button>
              <button disabled={reading} onClick={() => input.current?.click()}>
                {reading ? "Reading…" : "Choose file"}
              </button>
              <input
                hidden
                type="file"
                aria-label="Choose a Riddles file"
                ref={input}
                accept=".json,application/json"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (file) void openFile(file);
                }}
              />
            </div>
            <p className="small muted">
              Choose a trail or walk file to preview it before importing. Keep files private. They
              exclude player scores, map tiles and image files.
            </p>
            {fileError && (
              <div className="banner err" role="alert">
                {fileError}
              </div>
            )}
            {current && (
              <small>
                {current.trails.length ? `As of ${dateOf(current)}` : "No saved trails yet."}
              </small>
            )}
            {current?.trails.map((entry) => {
              const doc = latest(entry);
              const n = stationCount(doc);
              return (
                <div className="backup-line backup-row" key={doc.trackId}>
                  <div>
                    <strong>
                      <bdi>{trailName(doc)}</bdi>
                    </strong>
                    <small>
                      {n} station{n === 1 ? "" : "s"} · {entry.draft ? "Draft" : ""}
                      {entry.draft && entry.published ? " + " : ""}
                      {entry.published ? `Published v${entry.publishedVersion}` : ""}
                    </small>
                  </div>
                  <button
                    aria-label={`Export ${trailName(doc)}`}
                    disabled={loading}
                    onClick={() => download({ ...current, trails: [entry] })}
                  >
                    Export
                  </button>
                </div>
              );
            })}
          </section>
          {walk === undefined ? (
            <p className="banner warn">Couldn't check for an unfinished walk in this browser.</p>
          ) : (
            walk && (
              <section className="card">
                <h2>Unfinished walk</h2>
                <p className="small muted">
                  This walk is only in this browser. Download it separately to carry on elsewhere.
                </p>
                <div className="backup-line">
                  <Link to="/walk">
                    <bdi>{walk.name || "Unnamed walk"}</bdi> · {walk.points.length} pins
                  </Link>
                  <button onClick={downloadWalk}>Download walk</button>
                </div>
              </section>
            )
          )}
          <DeviceCopies backup={backup} review={review} download={download} />
        </>
      )}
    </div>
  );
}
