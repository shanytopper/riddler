import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.ts";
import { WalkMap } from "../components/WalkMap.tsx";
import { RouteSketch, WalkRoute } from "../components/WalkRoute.tsx";
import { locate, validLocation, type Fix } from "../walk/location.ts";
import {
  addPoint,
  checkWalk,
  lengthMetres,
  moveStation,
  newWalk,
  pointName,
  toDraft,
  walkRoute,
  type FieldWalk,
  type Kind,
  type RouteType,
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
  const [initial] = useState(initialWalk);
  const [walk, setWalk] = useState<FieldWalk>(() => initial.walk ?? newWalk());
  const persisted = useRef(initial.walk);
  const [selected, setSelected] = useState<string | null>(null);
  const [adjust, setAdjust] = useState(false);
  const [capture, setCapture] = useState<Capture | null>(null);
  const [review, setReview] = useState(false);
  const [complete, setComplete] = useState(false);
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

  const { pins, path, start, finish, heldFinish, needsFinish } = walkRoute(walk);
  const active = pins.find((p) => p.id === selected);
  const stations = pins.filter((p) => p.kind === "station");
  const loop = walk.route === "loop";
  const checking = review && !active && !capture;
  const stationCount = `${stations.length} ${stations.length === 1 ? "station" : "stations"}`;
  const length = formatLength(lengthMetres(path));
  const stationIndex = stations.findIndex((p) => p.id === selected);
  const saved = persisted.current !== null && !storageError;
  const showTop = () => heading.current?.scrollIntoView({ block: "start" });

  function select(id: string | null) {
    setSelected(id);
    setAdjust(false);
    setError("");
    showTop();
  }

  function chooseRoute(route: RouteType) {
    if (walk.route === route || saving) return;
    // A pending fix belongs to the old route, especially a separate finish.
    if (capture?.mode === "locating" || capture?.kind === "end") cancelCapture();
    if (active?.kind === "end") select(null);
    commit({ ...walk, route });
  }

  function finishWalk() {
    if (!walk.name.trim()) {
      const date = new Date().toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
      commit({ ...walk, name: `Trail · ${date}` });
    }
    select(null);
    setReview(true);
  }

  function keepWalking() {
    cancelCapture();
    setReview(false);
    setSaveIssue(null);
    select(null);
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

  function removePin(pin: Stop, name: string) {
    if (!window.confirm(`Remove ${name} and its note?`)) return;
    commit({ ...walk, points: walk.points.filter((p) => p.id !== pin.id) });
    if (pin.kind === "station" && stations.length === 1) keepWalking();
    else select(null);
  }

  function place(target: Target, fix: Fix) {
    if (!validLocation(fix.lat, fix.lng)) return;
    setCapture(null);
    if (target.replace) {
      updateStop(target.replace, fix);
      select(review && !active ? null : target.replace);
    } else {
      const next = addPoint(walk, target.kind, fix);
      commit(next);
      select(
        review ? null : next.points.find((p) => !walk.points.some((old) => old.id === p.id))!.id,
      );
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
      keepWalking();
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
        persisted.current = null;
        setStorageError("");
      } catch {
        // Preserve changes made on another tab even if the server accepted our snapshot.
        setStorageError(
          "A separate copy is still on this device. Check it before starting another walk.",
        );
      }
      setComplete(true);
      showTop();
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

  if (complete)
    return (
      <main className="walk wrap" ref={heading}>
        <section className="walk-success walk-panel">
          <svg width="60" height="60" viewBox="0 0 60 60" aria-hidden="true">
            <circle cx="30" cy="30" r="30" fill="#e4f2e6" />
            <path
              d="M17 30l9 9 17-19"
              stroke="#1f5e3b"
              fill="none"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <h1 role="status">Draft saved</h1>
          <strong dir="auto">{walk.name.trim()}</strong>
          <p className="muted">
            {loop ? "Loop" : "Point to point"} · {stationCount} · {length}
          </p>
          <p>
            Your pins and private notes are in Tracks. You can add riddles later. Players can’t see
            this draft.
          </p>
          {storageError && (
            <p role="alert" className="banner warn">
              {storageError}
            </p>
          )}
          <Link className="walk-link" to="/" replace>
            Back to tracks
          </Link>
          <Link to={`/tracks/${walk.id}`} replace>
            Open draft in editor
          </Link>
        </section>
      </main>
    );

  const routeControl = <WalkRoute route={walk.route} onChoose={chooseRoute} disabled={saving} />;
  const nav = (
    <div className="walk-between walk-nav">
      {review ? (
        <button className="ghost" disabled={saving} onClick={keepWalking}>
          ← Keep walking
        </button>
      ) : (
        <Link to="/">← Tracks</Link>
      )}
      <span className="walk-status" role="status">
        {!online && "Offline · "}
        {storageError ? "Unsaved changes" : saved ? "Saved on this device" : ""}
      </span>
    </div>
  );

  if (!walk.route)
    return (
      <main className="walk wrap" ref={heading}>
        {nav}
        <section className="walk-intro">
          <p className="walk-kicker">Walk a trail</p>
          <h1>Where will the trail end?</h1>
          <p className="muted">You can change this at any time.</p>
          {routeControl}
          {walk.points.length > 0 && (
            <p className="muted">Your saved pins and notes are still here.</p>
          )}
        </section>
      </main>
    );

  const endpointName = (point: typeof start) =>
    !point
      ? "First station"
      : point.kind === "station"
        ? pointName(point)
        : `${pointName(point)} pin`;
  const issue = checking ? checkWalk(walk) : null;
  const moveFinish = needsFinish && finish?.kind === "end";

  return (
    <main className="walk wrap" ref={heading}>
      {nav}
      <div className="walk-heading">
        <h1>{checking ? "Finish your walk" : review ? "Edit stop" : "Walk a trail"}</h1>
        {pins.length > 0 && (
          <span className="walk-stats">
            {stationCount}
            {path.length > 1 && <> · {length}</>}
          </span>
        )}
      </div>
      {routeControl}
      {storageError && (
        <div className="banner err" role="alert">
          {storageError}
        </div>
      )}
      {!online && (
        <div className="banner warn">
          Keep this page open. You can still drop pins. Reconnect to save your draft.
        </div>
      )}

      {checking && (
        <div className="walk-name">
          <label htmlFor="walk-name">Trail name</label>
          <input
            id="walk-name"
            dir="auto"
            type="text"
            placeholder="Name your trail"
            value={walk.name}
            disabled={saving}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => commit({ ...walk, name: e.currentTarget.value })}
          />
        </div>
      )}

      {heldFinish && !capture && (
        <section className="banner warn">
          <strong>You have a separate finish pin</strong>
          <p>
            Switch back to point to point to restore it, or choose what to do with it on this loop.
          </p>
          {heldFinish.notes && <p dir="auto">{heldFinish.notes}</p>}
          <div className="walk-buttons">
            <button onClick={() => updateStop(heldFinish.id, { kind: "station" })}>
              Keep as station
            </button>
            <button onClick={() => removePin(heldFinish, "the previous finish")}>Remove pin</button>
          </div>
        </section>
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
        <section className="walk-empty">
          <RouteSketch loop={loop} />
          <h2>Stand at your first station</h2>
          <p>
            {loop
              ? "This will be the start and finish of your loop."
              : "Your first station is the start. Your last station will be the finish."}
          </p>
          <button className="ghost" onClick={() => void mark({ kind: "start" })}>
            Mark a separate start here
          </button>
        </section>
      )}

      {pins.length > 0 && (
        <WalkMap
          pins={pins}
          path={path}
          activeId={active?.id ?? null}
          onSelect={(id) => {
            if (!saving && !capture) select(id);
          }}
          onMove={
            adjust && active && !capture
              ? (lat, lng) => {
                  if (validLocation(lat, lng)) updateStop(active.id, { lat, lng, accuracy: null });
                }
              : undefined
          }
        />
      )}

      {active && !capture && (
        <section className="walk-panel walk-edit" key={active.id}>
          <div className="walk-between">
            <h2>{pointName(active)}</h2>
            <button className="ghost" onClick={() => select(null)}>
              {review ? "Back to review" : "Done with pin"}
            </button>
          </div>
          <label htmlFor="pin-note">Private note (optional)</label>
          <textarea
            id="pin-note"
            dir="auto"
            maxLength={500}
            rows={2}
            value={active.notes}
            placeholder="What caught your eye here?"
            onChange={(e) => updateStop(active.id, { notes: e.currentTarget.value })}
          />
          <details
            onToggle={(e) => {
              if (!e.currentTarget.open) setAdjust(false);
            }}
          >
            <summary>
              Pin options <span>{accuracyText(active.accuracy)}</span>
            </summary>
            <p className="muted small">
              {active.lat.toFixed(6)}, {active.lng.toFixed(6)}
            </p>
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
                onClick={() => removePin(active, pointName(active))}
              >
                Remove
              </button>
            </div>
          </details>
        </section>
      )}

      {!capture && pins.length > 0 && (
        <>
          {!active && (
            <section className="walk-endpoints">
              <div className="walk-between">
                <span>{loop ? "Start & finish" : "Start"}</span>
                <strong>{endpointName(start)}</strong>
              </div>
              {!loop && (
                <div className="walk-between">
                  <span>Finish</span>
                  <strong>
                    {needsFinish && finish?.kind !== "end"
                      ? "Choose a finish"
                      : endpointName(finish)}
                  </strong>
                </div>
              )}
              {checking && needsFinish && (
                <p className="walk-hint">
                  {moveFinish
                    ? "Your finish pin is at the start. Move it to another spot or switch to a loop."
                    : "Mark a different finish here, keep walking to another station, or switch to a loop."}
                </p>
              )}
              {(!checking || !needsFinish) && (
                <p className="small muted">
                  {loop && "The trail returns to the start. "}
                  {path.length > 1 && "Distances are straight-line estimates."}
                </p>
              )}
              <div className="walk-buttons">
                {start?.kind !== "start" && (
                  <button disabled={saving} onClick={() => void mark({ kind: "start" })}>
                    Mark separate start
                  </button>
                )}
                {!loop && (finish?.kind !== "end" || needsFinish) && (
                  <button
                    disabled={saving}
                    onClick={() =>
                      void mark({
                        kind: "end",
                        replace: finish?.kind === "end" ? finish.id : undefined,
                      })
                    }
                  >
                    {moveFinish ? "Move finish here" : "Mark finish here"}
                  </button>
                )}
              </div>
            </section>
          )}
          <div className="walk-list">
            <h2>Stops in order</h2>
            {pins.map((p) => (
              <button
                key={p.id}
                className="walk-row"
                disabled={saving}
                aria-pressed={p.id === selected}
                onClick={() => select(p.id)}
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
        </>
      )}
      {error && !review && (
        <p role="alert" className="banner err">
          {error}
        </p>
      )}
      {!capture && !review && (
        <>
          {!active && (
            <button className="ghost walk-remove" onClick={discard}>
              {walk.points.length ? "Discard walk" : "Start over"}
            </button>
          )}
          <div className="walk-dock">
            <button className="primary" onClick={() => void mark({ kind: "station" })}>
              <Crosshair />
              Drop station pin here
            </button>
            <div className="walk-dock-actions">
              <button
                className="ghost"
                onClick={() => {
                  setCapture({ mode: "manual", kind: "station" });
                  showTop();
                }}
              >
                Enter coordinates
              </button>
              {stations.length > 0 && (
                <button className="walk-finish" onClick={finishWalk}>
                  Finish walk <span aria-hidden="true">→</span>
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {checking && (
        <div className="walk-dock">
          {error ? (
            <div className="banner err" role="alert">
              {error}
            </div>
          ) : (
            <p className="walk-save-hint" role="status">
              {!online
                ? "Reconnect to save. Your walk is still here."
                : (issue ?? "Private draft · Add riddles later in Tracks.")}
            </p>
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
          <button
            className="primary"
            disabled={saving || !online || !!saveIssue || !!issue}
            onClick={() => void save()}
          >
            {saving ? "Saving…" : "Save draft"}
          </button>
        </div>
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
