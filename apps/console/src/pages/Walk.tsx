import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api.ts";
import { WalkMap } from "../components/WalkMap.tsx";
import { locate, validLocation, type Fix } from "../walk/location.ts";
import {
  addPoint,
  checkWalk,
  labelPoints,
  lengthMetres,
  moveStation,
  newWalk,
  pointName,
  toDraft,
  type FieldWalk,
  type Kind,
  type Stop,
} from "../walk/model.ts";
import { readWalk, writeWalk } from "../walk/storage.ts";
import "./Walk.css";

type Target = { kind: Kind; replace?: string };
type Capture = Target &
  ({ mode: "locating" } | { mode: "manual"; error?: string } | { mode: "rough"; fix: Fix });

const pointTypes = { start: "start", station: "station", end: "finish" };

function initialWalk() {
  try {
    return { walk: readWalk(), failed: false };
  } catch {
    return { walk: null, failed: true };
  }
}

function formatLength(m: number) {
  return m < 1000 ? `${m} m` : `${(m / 1000).toFixed(2)} km`;
}

function accuracyText(accuracy: number | null) {
  return accuracy === null ? "Placed by hand" : `GPS ±${Math.ceil(accuracy)} m`;
}

function Crosshair() {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
      <path d="M12 1v3m0 16v3M1 12h3m16 0h3" />
    </svg>
  );
}

export function Walk() {
  const navigate = useNavigate();
  const [initial] = useState(initialWalk);
  const [walk, setWalk] = useState<FieldWalk>(() => initial.walk ?? newWalk());
  const persisted = useRef(initial.walk);
  const [selected, setSelected] = useState<string | null>(null);
  const [adjust, setAdjust] = useState(false);
  const [capture, setCapture] = useState<Capture | null>(null);
  const [review, setReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saveIssue, setSaveIssue] = useState<"auth" | "conflict" | null>(null);
  const [storageError, setStorageError] = useState("");
  const [online, setOnline] = useState(navigator.onLine);
  const pending = useRef<AbortController | null>(null);
  const heading = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      pending.current?.abort();
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const pins = labelPoints(walk.points);
  const active = pins.find((p) => p.id === selected);
  const stations = pins.filter((p) => p.kind === "station");
  const blocked = saving || !!capture || review;
  const stationIndex = stations.findIndex((p) => p.id === selected);
  const saved = persisted.current !== null && !storageError;
  const showTop = () => heading.current?.scrollIntoView({ block: "start" });

  function select(id: string | null) {
    setSelected(id);
    setAdjust(false);
    setError("");
    showTop();
  }

  function commit(next: FieldWalk) {
    setWalk(next);
    setError("");
    try {
      writeWalk(persisted.current, next);
      persisted.current = next;
      setStorageError("");
    } catch (e) {
      setStorageError(
        e instanceof Error && e.message.startsWith("The walk changed")
          ? "A different copy was saved in another tab. Your changes here are only in memory."
          : "This browser couldn't save your changes. Keep this page open and create the draft before leaving.",
      );
    }
  }

  function updateStop(id: string, patch: Partial<Stop>) {
    commit({ ...walk, points: walk.points.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  }

  function place(target: Target, fix: Fix) {
    if (!validLocation(fix.lat, fix.lng)) return;
    setCapture(null);
    if (target.replace) {
      updateStop(target.replace, fix);
      select(target.replace);
    } else {
      const next = addPoint(walk, target.kind, fix);
      commit(next);
      select(next.points.find((p) => !walk.points.some((old) => old.id === p.id))!.id);
    }
  }

  async function mark(target: Target) {
    if (pending.current) return;
    setError("");
    setAdjust(false);
    const controller = new AbortController();
    pending.current = controller;
    setCapture({ ...target, mode: "locating" });
    showTop();
    try {
      const fix = await locate(controller.signal);
      if (controller.signal.aborted) return;
      if (fix.accuracy === null || fix.accuracy > 30) setCapture({ ...target, mode: "rough", fix });
      else place(target, fix);
    } catch (e) {
      if (!controller.signal.aborted)
        setCapture({
          ...target,
          mode: "manual",
          error: e instanceof Error ? e.message : "Location unavailable.",
        });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  function cancelCapture() {
    pending.current?.abort();
    pending.current = null;
    setCapture(null);
  }

  function discard() {
    if (!window.confirm("Discard the walk and all of its pins from this browser?")) return;
    try {
      writeWalk(persisted.current, null);
      persisted.current = null;
      setWalk(newWalk());
      setStorageError("");
      select(null);
      setReview(false);
    } catch {
      setError("The copy in this browser changed. Reload before discarding it.");
    }
  }

  async function save() {
    if (saving) return;
    const issue = checkWalk(walk);
    if (issue) {
      setError(issue);
      return;
    }
    setSaving(true);
    setError("");
    setSaveIssue(null);
    try {
      const { trackId } = await api.saveWalk(toDraft(walk));
      if (trackId !== walk.id) throw new Error("Draft not confirmed.");
      try {
        writeWalk(persisted.current, null);
      } catch {
        // Preserve changes made on another tab even if the server accepted our snapshot.
      }
      navigate(`/tracks/${trackId}`, { replace: true });
    } catch (e) {
      if (api.isApiError(e) && e.status === 401) {
        setSaveIssue("auth");
        setError("Sign in again to send this walk.");
      } else if (api.isApiError(e) && e.status === 409) {
        setSaveIssue("conflict");
        setError("There is already a different draft for this walk. No changes were made to it.");
      } else
        setError(
          api.isApiError(e)
            ? e.message
            : "Couldn't confirm the draft. Check your connection and try again.",
        );
    } finally {
      setSaving(false);
    }
  }

  if (initial.failed)
    return (
      <div className="wrap">
        <Link to="/">← Tracks</Link>
        <p className="banner warn">
          Unable to read the walk stored in this browser. Check site storage and reload. No saved
          pins were overwritten.
        </p>
      </div>
    );

  return (
    <main className="walk wrap" ref={heading}>
      <div className="walk-between">
        <Link to="/">← Tracks</Link>
        <span className="walk-status" role="status">
          {!online ? "Offline · " : ""}
          {storageError ? "Unsaved changes" : saved ? "Saved on this device" : "On this device"}
        </span>
      </div>
      <div className="walk-between walk-heading">
        <h1>{review ? "Review your walk" : "Walk a trail"}</h1>
        {!blocked && stations.length > 0 && (
          <button
            type="button"
            className="walk-review"
            onClick={() => {
              select(null);
              setReview(true);
            }}
          >
            Create draft
          </button>
        )}
      </div>

      {storageError && (
        <div className="banner err" role="alert">
          {storageError}
        </div>
      )}
      {!online && (
        <div className="banner warn">
          You can still drop pins. Keep this page open. Reconnect to load maps and send your draft.
        </div>
      )}

      {pins.length > 0 && (
        <div className="walk-stats">
          <strong>
            {stations.length} {stations.length === 1 ? "station" : "stations"}
          </strong>
          {pins.length > 1 && (
            <span>{formatLength(lengthMetres(walk.points))} in straight lines</span>
          )}
        </div>
      )}

      {capture && (
        <section className="walk-panel" aria-live="polite">
          <h2>{capture.replace ? "Move pin" : `Mark ${pointTypes[capture.kind]}`}</h2>
          {capture.mode === "locating" && (
            <p className="walk-finding">
              <Crosshair />
              Finding your location…
            </p>
          )}
          {capture.mode === "rough" && (
            <>
              <p>
                Accuracy is only ±{Math.ceil(capture.fix.accuracy ?? 0)} m. Try again in a clearer
                spot, or keep this approximate pin.
              </p>
              <div className="walk-buttons">
                <button className="primary" onClick={() => void mark(capture)}>
                  Try again
                </button>
                <button onClick={() => place(capture, capture.fix)}>Keep pin</button>
              </div>
            </>
          )}
          {capture.mode === "manual" && (
            <>
              {capture.error && <p className="banner warn">{capture.error}</p>}
              <button className="ghost" onClick={() => void mark(capture)}>
                Retry GPS
              </button>
              <Coordinates
                initial={capture.replace ? active : undefined}
                apply={(fix) => place(capture, fix)}
              />
            </>
          )}
          <button className="ghost" onClick={cancelCapture}>
            Cancel
          </button>
        </section>
      )}

      {!pins.length && !capture && (
        <div className="walk-empty">
          <svg viewBox="0 0 320 138" fill="none" aria-hidden="true">
            <path
              d="M-10 30Q24 7 79 27T159 22T283 25T340 8M-15 47Q20 22 73 42T163 38T275 40T349 20M-5 102Q35 85 88 110T168 110T260 108T340 86M-5 119Q30 102 79 125T175 125T268 122T340 104"
              stroke="#c3d9c8"
              strokeWidth="1.3"
            />
            <path
              d="M64 97C107 106 90 40 139 57S205 125 255 62"
              stroke="#19583c"
              strokeDasharray="5 7"
              strokeLinecap="round"
              strokeWidth="3"
            />
            <circle cx="64" cy="97" r="9" fill="#19583c" stroke="white" strokeWidth="3" />
            <circle cx="139" cy="57" r="8" fill="#19583c" stroke="white" strokeWidth="3" />
            <path
              d="M255 66c-6-8-20-21-20-33a20 20 0 1 1 40 0c0 12-14 25-20 33Z"
              fill="#b15c10"
              stroke="white"
              strokeWidth="3"
            />
            <circle cx="255" cy="33" r="7" fill="white" />
          </svg>
          <h2>Stand at your first stop</h2>
          <p>
            Drop a pin and jot down what you notice. Your phone checks your location only when you
            ask.
          </p>
          <p className="small muted">Pins stay in this browser until you create a draft.</p>
        </div>
      )}

      {pins.length > 0 && (
        <WalkMap
          pins={pins}
          activeId={active?.id ?? null}
          onSelect={(id) => {
            if (!blocked) select(id);
          }}
          onMove={
            adjust && active && !blocked
              ? (lat, lng) => {
                  if (validLocation(lat, lng)) updateStop(active.id, { lat, lng, accuracy: null });
                }
              : undefined
          }
        />
      )}

      {active && !blocked && (
        <section className="walk-panel">
          <div className="walk-between">
            <h2>{pointName(active)}</h2>
            <button className="ghost" onClick={() => select(null)}>
              Done
            </button>
          </div>
          <p className="muted small">
            {accuracyText(active.accuracy)} · {active.lat.toFixed(6)}, {active.lng.toFixed(6)}
          </p>
          <label htmlFor="pin-note">Private note (optional)</label>
          <textarea
            key={active.id}
            id="pin-note"
            dir="auto"
            maxLength={500}
            rows={2}
            value={active.notes}
            placeholder="What caught your eye here?"
            onChange={(e) => updateStop(active.id, { notes: e.currentTarget.value })}
          />
          <div className="walk-buttons">
            <button onClick={() => setAdjust(!adjust)} aria-expanded={adjust}>
              {adjust ? "Lock pin" : "Adjust pin"}
            </button>
            <button onClick={() => void mark({ kind: active.kind, replace: active.id })}>
              Use current location
            </button>
          </div>
          {adjust && (
            <div className="walk-adjust">
              <p className="small">Drag the pin or tap the map. Changes save as you go.</p>
              <Coordinates
                key={`${active.id}-${active.lat}-${active.lng}`}
                initial={active}
                apply={(fix) => place({ kind: active.kind, replace: active.id }, fix)}
              />
            </div>
          )}
          <div className="walk-buttons">
            {active.kind === "station" && stations.length > 1 && (
              <>
                <button
                  disabled={stationIndex <= 0}
                  onClick={() => commit(moveStation(walk, active.id, -1))}
                >
                  ↑ Earlier
                </button>
                <button
                  disabled={stationIndex >= stations.length - 1}
                  onClick={() => commit(moveStation(walk, active.id, 1))}
                >
                  ↓ Later
                </button>
              </>
            )}
            <button
              className="ghost walk-remove"
              onClick={() => {
                if (!window.confirm(`Remove ${pointName(active)} and its note?`)) return;
                commit({ ...walk, points: walk.points.filter((p) => p.id !== active.id) });
                select(null);
              }}
            >
              Remove
            </button>
          </div>
        </section>
      )}

      {review && (
        <section className="walk-panel">
          <label htmlFor="walk-name">Trail name</label>
          <input
            id="walk-name"
            dir="auto"
            type="text"
            placeholder="Name your trail"
            value={walk.name}
            disabled={saving}
            onChange={(e) => commit({ ...walk, name: e.currentTarget.value })}
          />
          <p>
            Save these pins and private notes as an unpublished track. Open it in the editor to add
            riddles later.
          </p>
          {error && (
            <div className="banner err" role="alert">
              {error}
            </div>
          )}
          {saveIssue === "auth" && saved && (
            <button onClick={() => window.location.reload()}>Sign in again</button>
          )}
          {saveIssue === "conflict" && (
            <div className="walk-buttons">
              <Link to={`/tracks/${walk.id}`}>Open existing track</Link>
              <button
                onClick={() => {
                  commit({ ...walk, id: crypto.randomUUID() });
                  setSaveIssue(null);
                }}
              >
                Keep as separate walk
              </button>
            </div>
          )}
          <div className="walk-buttons">
            <button
              disabled={saving}
              onClick={() => {
                setReview(false);
                setSaveIssue(null);
                setError("");
              }}
            >
              Back to walk
            </button>
            <button
              className="primary"
              disabled={saving || !online || !!saveIssue}
              onClick={() => void save()}
            >
              {saving ? "Saving…" : "Save draft"}
            </button>
          </div>
        </section>
      )}

      {!capture && pins.length > 0 && (
        <div className="walk-list">
          <h2>Stops in order</h2>
          {pins.map((p) => (
            <button
              key={p.id}
              className="walk-row"
              disabled={saving}
              aria-pressed={p.id === selected}
              onClick={() => {
                setReview(false);
                setSaveIssue(null);
                select(p.id);
              }}
            >
              <span className="walk-number">{p.label}</span>
              <span>
                <strong>{pointName(p)}</strong>
                <span dir="auto">{p.notes.trim() || accuracyText(p.accuracy)}</span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          ))}
        </div>
      )}

      {!blocked && (
        <>
          <div className="walk-buttons walk-waypoints">
            {!pins.some((p) => p.kind === "start") && (
              <button onClick={() => void mark({ kind: "start" })}>Mark start here</button>
            )}
            {!pins.some((p) => p.kind === "end") && (
              <button onClick={() => void mark({ kind: "end" })}>Mark finish here</button>
            )}
          </div>
          <p className="small muted">
            Separate start and finish pins are optional. Otherwise the first and last stations serve
            as the endpoints.
          </p>
          {error && (
            <p role="alert" className="banner err">
              {error}
            </p>
          )}
          {(pins.length > 0 || saved) && (
            <button className="ghost walk-remove" onClick={discard}>
              Discard walk
            </button>
          )}
          <div className="walk-dock">
            <button className="primary" onClick={() => void mark({ kind: "station" })}>
              <Crosshair />
              Drop station pin here
            </button>
            <button
              className="ghost"
              onClick={() => {
                setCapture({ mode: "manual", kind: "station" });
                showTop();
              }}
            >
              Enter coordinates
            </button>
          </div>
        </>
      )}
    </main>
  );
}

function Coordinates({ initial, apply }: { initial?: Fix; apply: (fix: Fix) => void }) {
  const [lat, setLat] = useState(initial?.lat.toString() ?? "");
  const [lng, setLng] = useState(initial?.lng.toString() ?? "");
  const valid = lat.trim() !== "" && lng.trim() !== "" && validLocation(Number(lat), Number(lng));
  return (
    <form
      className="walk-coordinates"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) apply({ lat: Number(lat), lng: Number(lng), accuracy: null });
      }}
    >
      <label>
        Latitude
        <input
          type="number"
          min="-90"
          max="90"
          step="any"
          required
          value={lat}
          onChange={(e) => setLat(e.currentTarget.value)}
        />
      </label>
      <label>
        Longitude
        <input
          type="number"
          min="-180"
          max="180"
          step="any"
          required
          value={lng}
          onChange={(e) => setLng(e.currentTarget.value)}
        />
      </label>
      <button disabled={!valid} type="submit">
        Set pin
      </button>
    </form>
  );
}
