import type { Challenge, Location, TrackContent } from "@riddles/bundle-schema";
import type { WalkPin } from "../components/WalkMap.tsx";
import { distance, validLocation } from "../walk/location.ts";

export interface RouteStop {
  id: string;
  kind: "start" | "station" | "end";
  label: string;
  title: string;
  note: string;
  caption: string;
  hasLocation: boolean;
  riddle: boolean;
  index: number | null;
}

const captions: Record<Challenge["type"], string> = {
  text: "Text riddle",
  number: "Number riddle",
  choice: "Single choice",
  multi_choice: "Multiple choice",
};

/** Match the player's tolerance for a shared start and finish. */
function together(a?: WalkPin | null, b?: WalkPin | null) {
  return !!a && !!b && distance(a, b) < 1;
}

/** A leg's straight-line segments between pins, independent of its published estimate. */
export function routeOverview(content: TrackContent, legIndex = 0) {
  const leg = content.legs[legIndex];
  const stations = leg?.stations ?? [];
  function pin(id: string, label: string, location?: Location): WalkPin | null {
    if (leg?.map.kind !== "tiles" || !location || !validLocation(location.lat, location.lng))
      return null;
    return { id, label, lat: location.lat, lng: location.lng, accuracy: null };
  }

  const stationPins = stations.map((s, i) => pin(s.id, String(i + 1), s.location));
  const first = stationPins[0];
  const last = stationPins.at(-1);
  const start = pin("start", "S", leg?.start?.location);
  const end = pin("end", "F", leg?.end?.location);
  const loop = together(start, end);
  const atFirst = !leg?.start || together(start, first);
  const atLast = !leg?.end || together(end, last);
  const stops: RouteStop[] = [];
  if (leg) {
    stops.push({
      id: "start",
      kind: "start",
      label: "S",
      title: "Start",
      note: leg.start?.authoringNotes ?? "",
      caption: atFirst ? "First station" : "Separate start",
      hasLocation: Boolean(leg.start ? start : first),
      riddle: false,
      index: null,
    });
    stations.forEach((station, index) => {
      const label = String(index + 1);
      stops.push({
        id: station.id,
        kind: "station",
        label,
        title: station.title.en?.trim() || station.title.he?.trim() || `Station ${label}`,
        note: station.authoringNotes ?? "",
        caption: station.challenge ? captions[station.challenge.type] : "Information",
        hasLocation: Boolean(stationPins[index]),
        riddle: !!station.challenge,
        index,
      });
    });
    stops.push({
      id: "end",
      kind: "end",
      label: "F",
      title: "Finish",
      note: leg.end?.authoringNotes ?? "",
      caption: loop ? "Same as start" : atLast ? "Last station" : "Separate finish",
      hasLocation: Boolean(leg.end ? end : last),
      riddle: false,
      index: null,
    });
  }

  // An endpoint can share a marker with a station. Keep a return segment for loops.
  const pins = stationPins.filter((p) => p !== null);
  if (start && !atFirst) pins.unshift(start);
  if (end && !atLast && !loop) pins.push(end);
  const complete = stops.length > 0 && stops.every((s) => s.hasLocation);
  const path = complete && content.rules.order === "linear" ? [...pins] : [];
  if (loop && !atLast && path[0]) path.push(path[0]);
  const distanceMeters = path.length
    ? Math.round(path.reduce((sum, p, i) => sum + (i ? distance(path[i - 1]!, p) : 0), 0))
    : null;
  const riddles = stations.filter((s) => s.challenge);
  return {
    pins,
    path,
    stops,
    loop,
    distanceMeters,
    stationCount: stations.length,
    riddleCount: riddles.length,
    points: riddles.reduce((sum, s) => sum + s.points, 0),
  };
}
