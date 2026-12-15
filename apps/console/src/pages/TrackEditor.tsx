import type { Station, TrackContent } from "@riddles/bundle-schema";
import { useRef, useEffect, useState } from "react";
import { Link, useParams, useBlocker, useLocation, useNavigate } from "react-router-dom";
import { api, type Issue, type ValidationReport } from "../api.ts";
import { LocalizedField } from "../components/LocalizedField.tsx";
import { Leaderboard } from "../components/Leaderboard.tsx";
import { StationEditor } from "../components/StationEditor.tsx";
import type { ContextPin } from "../components/StationMap.tsx";
import { WaypointEditor } from "../components/WaypointEditor.tsx";
import type { EditStation, Loc } from "../model.ts";
import { blankStation } from "../model.ts";

import { routeOverview } from "../overview/route.ts";
import { TrailOverview } from "../overview/TrailOverview.tsx";
import { prepareDraft } from "../overview/draft.ts";
import "./TrackEditor.css";

/** The centre of a leg's map, where a newly added station starts (inside the bounds, so it is valid). */
function legCenter(content: TrackContent, legIndex: number): { lat: number; lng: number } {
  const map = content.legs[legIndex]?.map;
  const [west, south, east, north] =
    map && map.kind === "tiles" ? map.bounds : [34.8, 32.09, 34.82, 32.11];
  return { lat: (south + north) / 2, lng: (west + east) / 2 };
}

type Tab = "details" | "overview" | "leaderboard";
type Status = { kind: "ok" | "err" | "warn"; text: string } | null;

/** The ids the start and finish points use as context pins (station ids are uuids, so no clash). */
const START_PIN = "start";
const END_PIN = "end";

/**
 * Every placed point of the leg but `except` (a station id, START_PIN, or END_PIN), as faint
 * context pins for that point's map: the stations by number, the start as "S", the finish as "F".
 */
function contextPins(content: TrackContent, legIndex: number, except: string): ContextPin[] {
  const leg = content.legs[legIndex];
  if (!leg) return [];
  const pins: ContextPin[] = [];
  const add = (id: string, label: string, loc: { lat: number; lng: number } | undefined) => {
    if (id !== except && loc) pins.push({ id, label, lat: loc.lat, lng: loc.lng });
  };
  add(START_PIN, "S", leg.start?.location);
  leg.stations.forEach((station, i) =>
    add(station.id, String(i + 1), (station as unknown as EditStation).location),
  );
  add(END_PIN, "F", leg.end?.location);
  return pins;
}

type Section = "riddle" | "location" | "story";
export const leaveWarning = "Leave without saving your latest changes?";

export function TrackEditor({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const { id = "" } = useParams();
  return <Editor key={id} id={id} onDirtyChange={onDirtyChange} />;
}

function Editor({ id, onDirtyChange }: { id: string; onDirtyChange?: (dirty: boolean) => void }) {
  const [content, setContent] = useState<TrackContent | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [legIndex, setLegIndex] = useState(0);
  const [selected, setSelected] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState("");
  const [status, setStatus] = useState<Status>(null);
  const [review, setReview] = useState<{ report: ValidationReport; publish: boolean } | null>(null);
  const [followOverrides, setFollowOverrides] = useState<Record<number, boolean>>({});
  const revision = useRef(0);
  const location = useLocation();
  const navigate = useNavigate();
  const query = new URLSearchParams(location.search);
  const stopId = query.get("stop");
  const section = query.get("section");
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    if (window.confirm(leaveWarning)) blocker.proceed();
    else blocker.reset();
  }, [blocker]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    onDirtyChange?.(true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      onDirtyChange?.(false);
    };
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    let active = true;
    void api
      .track(id)
      .then((c) => {
        if (!active) return;
        setContent(c);
      })
      .catch(() => {
        if (active) setStatus({ kind: "err", text: "Could not load this trail." });
      });
    return () => {
      active = false;
    };
  }, [id]);

  const top = useRef<HTMLHeadingElement>(null);
  const reportPanel = useRef<HTMLDivElement>(null);
  const linkedLeg = Number(query.get("leg"));
  useEffect(() => {
    if (stopId && content?.legs[linkedLeg]) setLegIndex(linkedLeg);
  }, [stopId, linkedLeg, content]);
  useEffect(() => {
    top.current?.focus({ preventScroll: true });
    top.current?.scrollIntoView({ block: "start" });
  }, [stopId, section, legIndex, tab, content !== null]);
  useEffect(() => {
    if (!review) return;
    reportPanel.current?.focus({ preventScroll: true });
    reportPanel.current?.scrollIntoView({ block: "start" });
  }, [review]);

  function patch(fn: (draft: TrackContent) => void) {
    revision.current++;
    setContent((prev) => {
      if (!prev) return prev;
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
    setDirty(true);
    setReview(null);
    setStatus(null);
  }

  async function run(action: "save" | "check" | "review" | "publish") {
    if (busy || !content) return;
    const current = revision.current;
    setStatus(null);
    setBusy(action === "save" ? "Saving…" : action === "publish" ? "Publishing…" : "Checking…");
    try {
      // A pending GPS fix can still change a draft while a request is in flight.
      if (dirty) {
        await api.saveDraft(id, prepareDraft(content));
        if (current !== revision.current) return;
        setDirty(false);
      }
      if (action === "save") {
        setStatus({ kind: "ok", text: "Draft saved." });
      } else if (action === "publish") {
        if (!review?.publish || !review.report.ok || dirty) return;
        const { version } = await api.publish(id);
        setReview(null);
        setStatus({ kind: "ok", text: "Published version " + version + "." });
      } else {
        const report = await api.validate(id);
        if (current === revision.current)
          setReview({ report, publish: action === "review" && report.ok });
      }
    } catch (error) {
      setStatus({ kind: "err", text: message(error) });
    } finally {
      setBusy("");
    }
  }

  if (!content)
    return (
      <div className="wrap">
        {status ? (
          <div className="banner err">{status.text}</div>
        ) : (
          <p className="muted">Loading…</p>
        )}
        <Link to="/">← Tracks</Link>
      </div>
    );

  const { languages } = content;
  const title = content.name.en?.trim() || content.name.he?.trim() || content.slug;
  // Keep phone Back/Forward on the matching leg, even when two legs share an endpoint ID.
  const li = stopId && content.legs[linkedLeg] ? linkedLeg : legIndex;
  const leg = content.legs[li];
  const route = routeOverview(content, li);
  const finishFollowsStart = followOverrides[li] ?? route.loop;
  const setFinishFollowsStart = (value: boolean) =>
    setFollowOverrides((prev) => ({ ...prev, [li]: value }));
  const current = route.stops.find((s) => s.id === stopId);
  const active =
    current ?? route.stops.find((s) => s.id === selected) ?? route.stops[1] ?? route.stops[0];
  const position = current ? route.stops.indexOf(current) : -1;
  const center = legCenter(content, li);
  const station = current?.index != null ? leg?.stations[current.index] : undefined;
  const chooseLeg = (index: number) => {
    setLegIndex(index);
    setSelected("");
  };
  const open = (target: string, part: Section = "riddle", index = li) => {
    setTab("overview");
    setSelected(target);
    setReview(null);
    const params = new URLSearchParams({ stop: target, leg: String(index), section: part });
    void navigate(
      { search: "?" + params.toString() },
      { replace: !!stopId, state: { fromOverview: !stopId || !!location.state?.fromOverview } },
    );
  };
  const back = () => {
    setTab("overview");
    setReview(null);
    if (location.state?.fromOverview) void navigate(-1);
    else void navigate({ search: "" }, { replace: true });
  };

  const add = () => {
    if (!leg || leg.map.kind !== "tiles") return;
    const last = leg.stations.at(-1)?.location ?? center;
    const [west, south, east, north] = leg.map.bounds;
    const fresh = blankStation({
      lat: Math.max(south, Math.min(north, last.lat + 0.0003)),
      lng: Math.max(west, Math.min(east, last.lng + 0.0003)),
    });
    patch((c) => {
      (c.legs[li]!.stations as Station[]).push(fresh);
    });
    open(fresh.id, "location");
  };
  const move = (target: string, dir: -1 | 1) => {
    setSelected(target);
    patch((c) => {
      const arr = c.legs[li]!.stations as Station[];
      const i = arr.findIndex((s) => s.id === target);
      const j = i + dir;
      if (arr[i] && arr[j]) [arr[j], arr[i]] = [arr[i], arr[j]];
    });
  };
  const remove = () => {
    if (!leg || !current || current.index === null || leg.stations.length < 2) return;
    if (
      !window.confirm(
        "Remove station " +
          current.label +
          " (“" +
          current.title +
          "”) and all its notes and riddle content?",
      )
    )
      return;
    const index = current.index;
    setSelected((leg.stations[index + 1] ?? leg.stations[index - 1])!.id);
    patch((c) => {
      (c.legs[li]!.stations as Station[]).splice(index, 1);
    });
    back();
  };
  const jump = (link: Target) => {
    setReview(null);
    if (link.leg !== undefined && link.leg !== legIndex) chooseLeg(link.leg);
    if (link.stop) open(link.stop, link.section, link.leg);
    else {
      setTab(link.leg === undefined ? "details" : "overview");
      if (stopId) void navigate({ search: "" }, { replace: true });
    }
  };
  const canEdit = leg?.map.kind === "tiles";
  const waypointKind = current?.kind === "start" ? "start" : "end";
  const nearby = waypointKind === "start" ? leg?.stations[0] : leg?.stations.at(-1);
  const waypoint = leg?.[waypointKind];
  const inStop = current && canEdit;
  return (
    <main className="wrap wide trail-editor">
      <div className="editor-head">
        {inStop ? (
          <button className="ghost editor-back" onClick={back}>
            ← Back to overview
          </button>
        ) : (
          <Link to="/">← Tracks</Link>
        )}
        {content.legs.length > 1 && !inStop && tab === "overview" && (
          <select
            aria-label="Trail leg"
            value={li}
            onChange={(e) => chooseLeg(Number(e.target.value))}
          >
            {content.legs.map((_, i) => (
              <option key={i} value={i}>
                Leg {i + 1}
              </option>
            ))}
          </select>
        )}
      </div>
      <h1 ref={top} tabIndex={-1} dir="auto" className={inStop ? "editor-title-small" : ""}>
        {title}
      </h1>
      {!inStop && (
        <nav className="tabs" aria-label="Trail editor">
          {(["overview", "details", "leaderboard"] as const).map((t) => (
            <button
              key={t}
              className={t === tab ? "active" : ""}
              aria-pressed={t === tab}
              onClick={() => {
                setTab(t);
                setReview(null);
              }}
            >
              {t[0]!.toUpperCase() + t.slice(1)}
            </button>
          ))}
        </nav>
      )}
      {review && (
        <div className="card trail-review" ref={reportPanel} tabIndex={-1}>
          <ReportView
            report={review.report}
            content={content}
            publish={review.publish}
            jump={jump}
          />
          <div className="actions">
            {review.publish && (
              <button className="primary" disabled={!!busy} onClick={() => void run("publish")}>
                Publish to players
              </button>
            )}
            <button disabled={!!busy} onClick={() => setReview(null)}>
              {review.publish ? "Keep editing" : "Close"}
            </button>
          </div>
        </div>
      )}
      <div className="editor-content" inert={!!busy}>
        {inStop && leg ? (
          <section className="editor-point">
            <div className="focus-nav actions">
              <h2>
                {current.kind === "station"
                  ? "Station " + current.label + " of " + route.stationCount
                  : current.title}
              </h2>
              <button disabled={position === 0} onClick={() => open(route.stops[position - 1]!.id)}>
                Previous
              </button>
              <button
                disabled={position + 1 >= route.stops.length}
                onClick={() => open(route.stops[position + 1]!.id)}
              >
                Next
              </button>
            </div>
            {station && current.index !== null ? (
              <StationEditor
                key={station.id + ":" + section}
                station={station as unknown as EditStation}
                index={current.index}
                count={route.stationCount}
                initialSection={section === "story" || section === "location" ? section : "riddle"}
                languages={languages}
                center={center}
                context={contextPins(content, li, station.id)}
                update={(fn) =>
                  patch((c) => {
                    const target = c.legs[li]?.stations.find((s) => s.id === station.id);
                    if (target) fn(target as unknown as EditStation);
                  })
                }
                onMove={(dir) => move(station.id, dir)}
                onRemove={remove}
              />
            ) : (
              <WaypointEditor
                key={li + waypointKind}
                kind={waypointKind}
                waypoint={waypoint}
                languages={languages}
                context={contextPins(content, li, waypointKind)}
                defaultLocation={nearby?.location ?? center}
                onChange={(value) => {
                  if (!value) {
                    if (
                      (waypoint?.note || waypoint?.authoringNotes) &&
                      !window.confirm(
                        "Remove this " + current.title.toLowerCase() + " pin and its notes?",
                      )
                    )
                      return;
                    setFinishFollowsStart(false);
                  }
                  patch((c) => {
                    const l = c.legs[li]!;
                    if (!value) delete l[waypointKind];
                    else l[waypointKind] = value;
                    if (waypointKind === "start" && finishFollowsStart && value?.location && l.end)
                      l.end.location = { ...value.location };
                  });
                }}
                sameAsStart={
                  waypointKind === "end"
                    ? {
                        available: !!leg.start?.location,
                        checked: finishFollowsStart,
                        onToggle: (checked) => {
                          setFinishFollowsStart(checked);
                          if (checked)
                            patch((c) => {
                              const l = c.legs[li]!;
                              if (l.end && l.start?.location)
                                l.end.location = { ...l.start.location };
                            });
                        },
                      }
                    : undefined
                }
              />
            )}
          </section>
        ) : tab === "overview" ? (
          active && canEdit ? (
            <TrailOverview
              key={li}
              route={route}
              free={content.rules.order === "free"}
              selected={active}
              select={setSelected}
              open={open}
              move={move}
              add={add}
            />
          ) : (
            <p className="banner warn">
              This editor supports GPS trails. Image-map stops are read-only.
            </p>
          )
        ) : tab === "details" ? (
          <Details content={content} languages={languages} patch={patch} />
        ) : (
          <div className="card">
            <Leaderboard trackId={id} />
          </div>
        )}
      </div>
      <footer className="trail-bar">
        {status && (
          <div
            role={status.kind === "err" ? "alert" : "status"}
            className={"banner " + status.kind}
          >
            {status.text}
          </div>
        )}
        <div className="actions">
          <button
            className={dirty ? "primary" : ""}
            disabled={!!busy || !dirty}
            onClick={() => void run("save")}
          >
            {dirty ? "Save draft" : "Saved"}
          </button>
          <button disabled={!!busy} onClick={() => void run("check")}>
            Check trail
          </button>
          <span className="small muted" role="status">
            {busy || (dirty ? "Unsaved changes" : "")}
          </span>
          <button
            className="trail-publish"
            disabled={!!busy || !!review?.publish}
            onClick={() => void run("review")}
          >
            Publish
          </button>
        </div>
      </footer>
    </main>
  );
}

function Details({
  content,
  languages,
  patch,
}: {
  content: TrackContent;
  languages: readonly string[];
  patch: (fn: (draft: TrackContent) => void) => void;
}) {
  const rules = content.rules;
  return (
    <div className="card">
      <LocalizedField
        label="Track name"
        value={content.name as Loc}
        languages={languages}
        onChange={(lang, text) => patch((c) => void ((c.name as Loc)[lang] = text))}
      />
      <LocalizedField
        label="Description"
        value={content.description as Loc}
        languages={languages}
        multiline
        onChange={(lang, text) => patch((c) => void ((c.description as Loc)[lang] = text))}
      />
      <LocalizedField
        label="Safety notes"
        value={content.safetyNotes as Loc}
        languages={languages}
        multiline
        onChange={(lang, text) => patch((c) => void ((c.safetyNotes as Loc)[lang] = text))}
      />

      <h2>Rules</h2>
      <div className="row">
        <div className="field">
          <label htmlFor="station-order">Order</label>
          <select
            id="station-order"
            value={rules.order}
            onChange={(e) => {
              const order = e.target.value as typeof rules.order;
              patch((c) => {
                c.rules.order = order;
                if (order === "free") c.rules.visibility = "all";
              });
            }}
          >
            <option value="linear">Linear (fixed sequence)</option>
            <option value="free">Free (any order)</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="station-visibility">Visibility</label>
          <select
            id="station-visibility"
            value={rules.visibility}
            onChange={(e) =>
              patch((c) => void (c.rules.visibility = e.target.value as typeof c.rules.visibility))
            }
          >
            <option value="progressive" disabled={rules.order === "free"}>
              Progressive (reveal as you go)
            </option>
            <option value="all">All shown from the start</option>
          </select>
          {rules.order === "free" ? (
            <div className="small muted">
              Players need to see every station to choose their route.
            </div>
          ) : null}
        </div>
      </div>
      <div className="row">
        <div className="field">
          <label>Give up available</label>
          <select
            value={rules.revealAndContinue}
            onChange={(e) =>
              patch(
                (c) =>
                  void (c.rules.revealAndContinue = e.target
                    .value as typeof c.rules.revealAndContinue),
              )
            }
          >
            <option value="afterFirstHint">After the first hint</option>
            <option value="immediately">Immediately</option>
          </select>
        </div>
        <div className="field">
          <label>Wrong-choice penalty (%)</label>
          <input
            type="number"
            min={0}
            max={100}
            value={rules.wrongChoicePenaltyPercent}
            onChange={(e) =>
              patch((c) => void (c.rules.wrongChoicePenaltyPercent = Number(e.target.value)))
            }
          />
        </div>
      </div>
      <label className="actions">
        <input
          type="checkbox"
          checked={rules.leaderboard}
          style={{ width: "auto" }}
          onChange={(e) => patch((c) => void (c.rules.leaderboard = e.target.checked))}
        />
        Leaderboard enabled
      </label>
    </div>
  );
}

interface Target {
  label: string;
  leg?: number;
  stop?: string;
  section?: Section;
}

function targetOf(content: TrackContent, path: string): Target | null {
  const match = /^\/legs\/(\d+)\/(stations\/(\d+)|start|end)(?:\/([^/]+))?/.exec(path);
  if (!match)
    return /^\/(name|description|safetyNotes|rules)(\/|$)/.test(path) ? { label: "Details" } : null;
  const li = Number(match[1]);
  const leg = content.legs[li];
  if (!leg || leg.map.kind !== "tiles") return null;
  const prefix = content.legs.length > 1 ? "Leg " + (li + 1) + " · " : "";
  if (match[3] === undefined)
    return { leg: li, stop: match[2], label: prefix + (match[2] === "start" ? "Start" : "Finish") };
  const i = Number(match[3]);
  const station = leg.stations[i];
  if (!station) return null;
  const field = match[4] ?? "";
  const section = ["location", "arrival"].includes(field)
    ? "location"
    : ["intro", "reveal"].includes(field)
      ? "story"
      : "riddle";
  return { leg: li, stop: station.id, label: prefix + "Station " + (i + 1), section };
}

function ReportView({
  content,
  report,
  publish,
  jump,
}: {
  content: TrackContent;
  report: ValidationReport;
  publish: boolean;
  jump: (to: Target) => void;
}) {
  const stations = content.legs.flatMap((l) => l.stations);
  const riddles = stations.filter((s) => s.challenge).length;
  const line = (issue: Issue, i: number) => {
    const target = targetOf(content, issue.path);
    const field = issue.path
      .replace(/^\/legs\/\d+\/(?:stations\/\d+|start|end)\/?/, "")
      .replace(/^\//, "")
      .replaceAll("/", " · ");
    return (
      <li key={i}>
        {target && (
          <button className="ghost" onClick={() => jump(target)}>
            {target.label}
          </button>
        )}
        {field && <span className="small">{field} — </span>}
        {issue.message}
      </li>
    );
  };
  return (
    <>
      <h2>
        {publish
          ? "Publish this trail?"
          : report.ok
            ? "Trail passed the checks"
            : "Fix these before publishing"}
      </h2>
      {publish && (
        <p>
          This makes a new version available to players. Players won’t see your private field notes.
        </p>
      )}
      <p className="muted">
        {stations.length === 1 ? "1 station" : stations.length + " stations"} ·{" "}
        {riddles === 1 ? "1 riddle" : riddles + " riddles"} ·{" "}
        {content.languages.join(" / ").toUpperCase()}
      </p>
      {report.errors.length > 0 && <ul className="banner err">{report.errors.map(line)}</ul>}
      {report.warnings.length > 0 && (
        <>
          <strong>Warnings</strong>
          <ul className="banner warn">{report.warnings.map(line)}</ul>
        </>
      )}
    </>
  );
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
