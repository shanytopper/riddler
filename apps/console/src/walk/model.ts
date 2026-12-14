import type { Station, TrackContent } from "@riddles/bundle-schema";
import { validLocation, type Fix } from "./location.ts";

export type Kind = "start" | "station" | "end";
export type RouteType = "loop" | "point-to-point";
export interface Stop extends Fix {
  id: string;
  kind: Kind;
  notes: string;
}
export interface FieldWalk {
  id: string;
  legId: string;
  name: string;
  /** Absent until chosen, including when resuming a walk from the original wizard. */
  route?: RouteType;
  points: Stop[];
}

export function newWalk(): FieldWalk {
  return { id: crypto.randomUUID(), legId: crypto.randomUUID(), name: "", points: [] };
}

export function addPoint(walk: FieldWalk, kind: Kind, fix: Fix): FieldWalk {
  if (!validLocation(fix.lat, fix.lng)) throw new Error("Check your coordinates.");
  if (kind === "end" && walk.route === "loop") throw new Error("A loop finishes at its start.");
  if (kind !== "station" && walk.points.some((p) => p.kind === kind))
    throw new Error("Move the existing point instead.");
  const point: Stop = {
    ...fix,
    id: crypto.randomUUID(),
    kind,
    notes: "",
  };
  const points = walk.points.slice();
  const finish = points.findIndex((p) => p.kind === "end");
  const at = kind === "start" ? 0 : finish < 0 ? points.length : finish;
  points.splice(at, 0, point);
  return { ...walk, points };
}

export function moveStation(walk: FieldWalk, id: string, by: 1 | -1): FieldWalk {
  const points = walk.points.slice();
  const i = points.findIndex((p) => p.id === id);
  const a = points[i];
  const b = points[i + by];
  if (a?.kind !== "station" || b?.kind !== "station") return walk;
  points[i] = b;
  points[i + by] = a;
  return { ...walk, points };
}

export function labelPoints(points: Stop[]) {
  let n = 0;
  return points.map((p) => ({
    ...p,
    label: p.kind === "station" ? String(++n) : p.kind === "start" ? "S" : "F",
  }));
}

export function distance(a: Fix, b: Fix) {
  const rad = Math.PI / 180;
  const hav =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(hav)));
}

export function lengthMetres(points: Stop[]) {
  return Math.round(
    points.reduce((sum, p, i) => {
      const prev = points[i - 1];
      return prev ? sum + distance(prev, p) : sum;
    }, 0),
  );
}

export function pointName(point: Stop & { label: string }) {
  if (point.kind !== "station") return point.kind === "start" ? "Start" : "Finish";
  return `Station ${point.label}`;
}

/** Keep captured pins intact across switches. Only the path repeats a loop's start. */
export function walkRoute(walk: FieldWalk) {
  const loop = walk.route === "loop";
  const pins = labelPoints(walk.points.filter((p) => !loop || p.kind !== "end"));
  const start = pins[0];
  const finish = loop ? start : pins.at(-1);
  const endPin = walk.points.find((p) => p.kind === "end");
  // A previously placed finish can be restored, kept as a station or explicitly removed.
  const heldFinish =
    loop && endPin && (start?.lat !== endPin.lat || start?.lng !== endPin.lng) ? endPin : undefined;
  // The player treats endpoints less than one metre apart as a loop.
  const needsFinish = Boolean(
    walk.route === "point-to-point" && start && finish && distance(start, finish) < 1,
  );
  const path = loop && start && pins.length > 1 ? [...pins, start] : pins;
  return { pins, start, finish, heldFinish, needsFinish, path };
}

export function checkWalk(walk: FieldWalk): string | null {
  if (!walk.points.some((p) => p.kind === "station"))
    return "Add a station before creating a draft.";
  const { heldFinish, needsFinish } = walkRoute(walk);
  if (heldFinish) return "Choose what to do with the previous finish pin.";
  if (needsFinish) return "Choose a different finish or switch to a loop.";
  if (!walk.name.trim()) return "Give your trail a name.";
  for (const p of labelPoints(walk.points)) {
    if (!validLocation(p.lat, p.lng)) return `Check the location of ${pointName(p)}.`;
    if (p.notes.length > 500) return `Shorten the note at ${pointName(p)} to 500 characters.`;
  }
  return null;
}

const placement = ({ lat, lng, notes }: Stop) => ({
  location: { lat, lng },
  ...(notes.trim() ? { authoringNotes: notes.trim() } : {}),
});

/** Only chosen pins enter the draft. The bundle builder strips the private notebook. */
export function toDraft(walk: FieldWalk): TrackContent {
  const issue = checkWalk(walk);
  if (issue) throw new Error(issue);
  const { pins: points, path } = walkRoute(walk);
  const stations = points
    .filter((p) => p.kind === "station")
    .map((p): Station => {
      return {
        id: p.id,
        ...placement(p),
        title: { he: `תחנה ${p.label}`, en: `Station ${p.label}` },
        arrival: { methods: [], automatic: false },
        reveal: { as: "pin" },
        challenge: null,
        hints: [],
        points: 0,
      };
    });
  const start = walk.points.find((p) => p.kind === "start");
  const end = walk.points.find((p) => p.kind === "end");
  // The editor links equal start and finish waypoints. Copy coordinates only, so the
  // station's own private note never becomes a second note on either waypoint.
  const origin = points[0]!;
  const shared = walk.route === "loop" ? { ...origin, notes: "" } : undefined;
  const startPoint = start ?? shared;
  const endPoint = end ?? shared;
  const name = walk.name.trim();
  const distanceMeters = lengthMetres(path);
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  return {
    schemaVersion: 1,
    trackId: walk.id,
    slug: "walk",
    name: { he: name, en: name },
    languages: ["he", "en"],
    defaultLanguage: "he",
    description: { he: "תיאור המסלול", en: "Track description" },
    safetyNotes: { he: "הנחיות בטיחות", en: "Safety notes" },
    difficulty: "easy",
    estimate: {
      distanceMeters,
      durationMinutes: Math.ceil(distanceMeters / 70) + stations.length * 5,
    },
    rules: {
      order: "linear",
      visibility: "progressive",
      revealAndContinue: "afterFirstHint",
      wrongChoicePenaltyPercent: 25,
      timeBonus: null,
      leaderboard: true,
    },
    media: [],
    legs: [
      {
        id: walk.legId,
        map: {
          kind: "tiles",
          bounds: [
            Math.min(...lngs) - 0.005,
            Math.min(...lats) - 0.005,
            Math.max(...lngs) + 0.005,
            Math.max(...lats) + 0.005,
          ],
          minZoom: 13,
          maxZoom: 18,
        },
        stations: stations as [Station, ...Station[]],
        ...(startPoint ? { start: placement(startPoint) } : {}),
        ...(endPoint ? { end: placement(endPoint) } : {}),
      },
    ],
  };
}
