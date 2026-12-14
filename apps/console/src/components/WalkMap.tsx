import type { FeatureCollection, LineString } from "geojson";
import { LngLatBounds, Map as MlMap, Marker, type GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { basemapLabel, consoleStyle, getLastBasemap, rememberBasemap } from "../map.ts";
import "./WalkMap.css";

export interface WalkPin {
  id: string;
  label: string;
  lat: number;
  lng: number;
}

interface Props {
  pins: WalkPin[];
  path: WalkPin[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onMove?: (lat: number, lng: number) => void;
}

function fit(map: MlMap, pins: WalkPin[]) {
  const first = pins[0];
  if (!first) return;
  const bounds = new LngLatBounds();
  for (const p of pins) bounds.extend([p.lng, p.lat]);
  if (bounds.getNorth() === bounds.getSouth() && bounds.getWest() === bounds.getEast()) {
    map.jumpTo({ center: [first.lng, first.lat], zoom: 17 });
  } else {
    // Leave space for the route even when a phone is also showing the note editor.
    const pad = Math.max(24, Math.min(54, Math.round(map.getContainer().clientHeight * 0.19)));
    map.fitBounds(bounds, {
      padding: { left: 58, right: 58, top: pad + 8, bottom: pad },
      maxZoom: 18,
      duration: 0,
    });
  }
}

function route(pins: WalkPin[]): FeatureCollection<LineString> {
  const coordinates = pins.map((p) => [p.lng, p.lat]);
  return {
    type: "FeatureCollection",
    features:
      coordinates.length < 2
        ? []
        : [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } }],
  };
}

// A circular trail can place the start, first station and finish on the very same spot.
// Spread just their tap targets. The actual route and saved coordinates stay unchanged.
function offsets(pins: WalkPin[]) {
  const groups = new Map<string, string[]>();
  for (const { id, lat, lng } of pins) {
    const key = `${lat},${lng}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)?.push(id);
  }
  const shifts = new Map<string, number>();
  for (const ids of groups.values()) {
    ids.forEach((id, i) => shifts.set(id, (i - (ids.length - 1) / 2) * 37));
  }
  return shifts;
}

/** One map for a walk. Only the selected pin can move, and only while editing. */
export function WalkMap(props: Props) {
  const { pins, path, activeId, onMove } = props;
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const current = useRef(props);
  current.current = props;
  const [basemap, setBasemap] = useState(getLastBasemap);
  const [unavailable, setUnavailable] = useState(false);
  const [tileError, setTileError] = useState(false);

  useEffect(() => {
    if (!container.current) return;
    let m: MlMap;
    try {
      m = new MlMap({
        container: container.current,
        style: consoleStyle(getLastBasemap()),
        dragRotate: false,
        maxPitch: 0,
        renderWorldCopies: false,
      });
    } catch {
      setUnavailable(true);
      return;
    }
    // MapLibre 6 can also return early without a style when WebGL initialization fails.
    if (!m.style) {
      setUnavailable(true);
      return;
    }
    m.touchZoomRotate.disableRotation();
    map.current = m;
    m.on("style.load", () => {
      m.addSource("walk", { type: "geojson", data: route(current.current.path) });
      m.addLayer({
        id: "walk-edge",
        type: "line",
        source: "walk",
        paint: { "line-color": "#fff", "line-width": 6, "line-opacity": 0.86 },
      });
      m.addLayer({
        id: "walk-line",
        type: "line",
        source: "walk",
        paint: { "line-color": "#154d35", "line-width": 3, "line-dasharray": [3, 2] },
      });
    });
    m.on("error", () => setTileError(true));
    m.on("sourcedata", (e) => {
      if (e.sourceId === "base" && e.isSourceLoaded && e.tile?.state === "loaded")
        setTileError(false);
    });
    m.on("click", (e) => {
      const { activeId, onMove } = current.current;
      if (activeId && markers.current.has(activeId)) onMove?.(e.lngLat.lat, e.lngLat.lng);
    });
    return () => {
      for (const marker of markers.current.values()) marker.remove();
      markers.current.clear();
      m.remove();
      map.current = null;
    };
  }, []);

  // Keep the operator's zoom while typing or moving a pin. Refit on each new capture.
  const geometry = JSON.stringify(path, ["id", "label", "lat", "lng"]);
  const editable = Boolean(onMove);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const live = markers.current;
    const shifts = offsets(pins);
    const refit = live.size !== pins.length || pins.some((p) => !live.has(p.id));
    for (const [id, marker] of live) {
      if (!shifts.has(id)) {
        marker.remove();
        live.delete(id);
      }
    }
    for (const { id, label, lng, lat } of pins) {
      let marker = live.get(id);
      if (!marker) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "walk-map-pin";
        button.addEventListener("click", (e) => {
          e.stopPropagation(); // selecting a station must never move the previous one
          current.current.onSelect(id);
        });
        marker = new Marker({ element: button }).setLngLat([lng, lat]).addTo(m);
        marker.on("dragend", (e) => {
          const at = e.target.getLngLat();
          if (current.current.activeId === id) current.current.onMove?.(at.lat, at.lng);
        });
        live.set(id, marker);
      }
      const button = marker.getElement();
      button.textContent = label;
      button.setAttribute(
        "aria-label",
        label === "S" ? "Start" : label === "F" ? "Finish" : `Station ${label}`,
      );
      button.setAttribute("aria-pressed", String(id === activeId));
      marker.setDraggable(id === activeId && editable);
      marker.setOffset([shifts.get(id) ?? 0, 0]).setLngLat([lng, lat]);
    }
    m.getSource<GeoJSONSource>("walk")?.setData(route(path));
    const selected = pins.find((p) => p.id === activeId);
    if (refit) fit(m, pins);
    else if (selected && !m.getBounds().contains([selected.lng, selected.lat])) {
      m.jumpTo({ center: [selected.lng, selected.lat] });
    }
  }, [geometry, activeId, editable]);

  const other = basemap === "streets" ? "satellite" : "streets";
  if (unavailable)
    return (
      <p className="small muted" role="status">
        Map preview unavailable. Use the stop list or enter coordinates.
      </p>
    );
  return (
    <div className="walk-map" role="group" aria-label="Trail map">
      <div ref={container} className="walk-map-view" />
      <button
        className="walk-map-switch"
        type="button"
        onClick={() => {
          setBasemap(other);
          rememberBasemap(other);
          map.current?.setStyle(consoleStyle(other), { diff: false });
        }}
      >
        {basemapLabel(other)}
      </button>
      <button
        className="walk-map-fit"
        type="button"
        aria-label="Fit all stops"
        title="Fit all stops"
        onClick={() => {
          if (map.current) fit(map.current, pins);
        }}
      >
        <svg
          width="21"
          height="21"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>
      {tileError && (
        <span className="walk-map-alert" role="status">
          Map tiles unavailable
        </span>
      )}
    </div>
  );
}
