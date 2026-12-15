import type { FeatureCollection, LineString } from "geojson";
import {
  LngLatBounds,
  Map as MlMap,
  Marker,
  MercatorCoordinate,
  NavigationControl,
  type GeoJSONSource,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { basemapLabel, consoleStyle, getLastBasemap, rememberBasemap } from "../map.ts";
import { accuracyCircle } from "../walk/accuracyCircle.ts";
import type { Fix } from "../walk/location.ts";
import "./WalkMap.css";

export interface WalkPin extends Fix {
  id: string;
  label: string;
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

function selectedPin({ pins, activeId }: Props) {
  return pins.find((pin) => pin.id === activeId);
}

function focusAccuracy(map: MlMap, pin: WalkPin) {
  if (!pin.accuracy) return;
  // At route scale even a 5 m radius can hide under the 36 px marker. Frame the
  // real radius instead of exaggerating it. Mercator's world is 512 px at zoom 0.
  const scale = MercatorCoordinate.fromLngLat(pin).meterInMercatorCoordinateUnits();
  const target = Math.max(32, 0.3 * map.getContainer().clientHeight);
  const zoom = Math.log2(target / (512 * pin.accuracy * scale));
  map.jumpTo({ center: [pin.lng, pin.lat], zoom: Math.min(20, zoom) });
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
  const follow = useRef(true);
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
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    map.current = m;
    m.on("movestart", (event) => {
      if (event.originalEvent) follow.current = false;
    });
    m.on("style.load", () => {
      m.addSource("walk-accuracy", {
        type: "geojson",
        data: accuracyCircle(selectedPin(current.current)),
      });
      m.addLayer({
        id: "walk-accuracy-fill",
        type: "fill",
        source: "walk-accuracy",
        paint: { "fill-color": ["get", "color"], "fill-opacity": 0.2 },
      });
      m.addLayer({
        id: "walk-accuracy-edge",
        type: "line",
        source: "walk-accuracy",
        paint: { "line-color": ["get", "color"], "line-width": 2, "line-opacity": 0.9 },
      });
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
      if (e.originalEvent.target !== m.getCanvas()) return;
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

  // A pan, zoom or explicit overview takes precedence until the next selection.
  useEffect(() => {
    follow.current = true;
  }, [activeId]);

  const selected = selectedPin(props);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const area = accuracyCircle(selected);
    m.getSource<GeoJSONSource>("walk-accuracy")?.setData(area);
    if (selected && area.features.length && follow.current) focusAccuracy(m, selected);
  }, [activeId, selected?.lat, selected?.lng, selected?.accuracy]);

  // Keep the operator's zoom while typing or moving a pin. Return to the route on deselection.
  // A free-order leg can have many pins and no connecting line.
  const geometry = JSON.stringify([pins, path], ["id", "label", "lat", "lng"]);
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
    if (!selected || (refit && !selected.accuracy)) fit(m, pins);
    else if (!selected.accuracy && !m.getBounds().contains([selected.lng, selected.lat])) {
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
          follow.current = false;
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
