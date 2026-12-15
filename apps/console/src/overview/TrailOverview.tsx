import { useState } from "react";
import { WalkMap } from "../components/WalkMap.tsx";
import type { routeOverview, RouteStop } from "./route.ts";

type Route = ReturnType<typeof routeOverview>;
interface Props {
  route: Route;
  free: boolean;
  selected: RouteStop;
  select: (id: string) => void;
  open: (id: string, section?: "location" | "riddle") => void;
  add: () => void;
  move: (id: string, direction: -1 | 1) => void;
}

function count(n: number, noun: string) {
  return n + " " + noun + (n === 1 ? "" : "s");
}

function Pin({ stop }: { stop: RouteStop }) {
  return (
    <span
      className={stop.kind === "station" ? "route-pin" : "route-pin " + stop.kind}
      aria-hidden="true"
    >
      {stop.label}
    </span>
  );
}

function Note({ stop }: { stop: RouteStop }) {
  return stop.note.trim() ? (
    <span className="route-note">
      <span>Private note</span> <bdi>{stop.note}</bdi>
    </span>
  ) : null;
}

export function TrailOverview({ route, free, selected, select, open, add, move }: Props) {
  const [reorder, setReorder] = useState(false);
  const { distanceMeters: meters, stationCount, riddleCount } = route;
  const endpoint = selected.kind !== "station";
  const pinId = route.pins.some((p) => p.id === selected.id)
    ? selected.id
    : selected.hasLocation && endpoint
      ? selected.kind === "start" || route.loop
        ? route.pins[0]?.id
        : route.pins.at(-1)?.id
      : null;
  return (
    <>
      <div className="route-summary">
        <span className="route-shape">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {route.loop ? (
              <path d="M20 9a8.5 8.5 0 1 1-4-5M20 3v6h-6" />
            ) : (
              <>
                <circle cx="5" cy="18" r="2.5" />
                <circle cx="19" cy="6" r="2.5" />
                <path d="M5 15.5V10a4 4 0 0 1 8 0v4a3 3 0 0 0 6 0V8.5" />
              </>
            )}
          </svg>
          {route.loop ? "Loop" : "Point to point"}
        </span>
        {free && <span>Any order</span>}
        <span>{count(stationCount, "station")}</span>
        <span>{count(riddleCount, "riddle")}</span>
        {riddleCount > 0 && <span>{count(route.points, "point")}</span>}
        {meters !== null && meters > 0 && (
          <span>
            {meters < 1000 ? meters + " m" : (meters / 1000).toFixed(1) + " km"} straight line
            between pins
          </span>
        )}
      </div>
      <div className="route-grid">
        <section className="route-preview card" aria-label="Map and selected stop">
          {route.pins.length > 0 ? (
            <WalkMap
              pins={route.pins}
              path={route.path}
              activeId={pinId ?? null}
              onSelect={select}
            />
          ) : (
            <p className="muted">Open a station’s location to place its pin.</p>
          )}
          <div className="route-selection" aria-live="polite">
            <Pin stop={selected} />
            <div className="route-name">
              <strong dir="auto">{selected.title}</strong>
              <span>
                {selected.caption}
                {!selected.hasLocation && " · No pin"}
              </span>
              <Note stop={selected} />
            </div>
          </div>
          <div className="actions route-tools">
            <button className="primary" onClick={() => open(selected.id)}>
              {endpoint
                ? "Edit " + selected.title.toLowerCase()
                : selected.riddle
                  ? "Edit riddle"
                  : "Add riddle"}
            </button>
            {!endpoint && <button onClick={() => open(selected.id, "location")}>Location</button>}
          </div>
        </section>

        <section className="route-list card" aria-label="Stops">
          <div className="route-list-head actions">
            <h2>Stops</h2>
            {stationCount > 1 && (
              <button className="ghost" aria-pressed={reorder} onClick={() => setReorder(!reorder)}>
                {reorder ? "Done" : "Reorder"}
              </button>
            )}
            {!reorder && <button onClick={add}>Add station</button>}
          </div>
          {reorder && (
            <div className="route-hint">
              {free
                ? "Change the station numbers. Players can visit in any order."
                : "Move stations up or down to change the playing order."}
            </div>
          )}
          <ol>
            {route.stops.map((stop) => (
              <li key={stop.id} className={selected.id === stop.id ? "is-selected" : ""}>
                <button
                  className="route-stop"
                  aria-current={selected.id === stop.id ? "true" : undefined}
                  onClick={() => (reorder ? select(stop.id) : open(stop.id))}
                >
                  <Pin stop={stop} />
                  <span className="route-name">
                    <strong dir="auto">{stop.title}</strong>
                    <span>
                      {stop.caption}
                      {!stop.hasLocation && " · No pin"}
                    </span>
                    <Note stop={stop} />
                  </span>
                  {!reorder && (
                    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                      <path d="m6 3 6 6-6 6" stroke="currentColor" strokeWidth="2" fill="none" />
                    </svg>
                  )}
                </button>
                {reorder && stop.index !== null && (
                  <div className="actions">
                    <button
                      aria-label={"Move station " + stop.label + " earlier"}
                      disabled={stop.index === 0}
                      onClick={() => move(stop.id, -1)}
                    >
                      ↑
                    </button>
                    <button
                      aria-label={"Move station " + stop.label + " later"}
                      disabled={stop.index === stationCount - 1}
                      onClick={() => move(stop.id, 1)}
                    >
                      ↓
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}
