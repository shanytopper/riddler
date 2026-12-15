import { validLocation } from "./location.ts";
import type { FieldWalk, Stop } from "./model.ts";

const KEY = "riddles.operator.walk.v1";

function isStop(p: Stop) {
  return (
    p &&
    ["start", "station", "end"].includes(p.kind) &&
    [p.id, p.notes].every((v) => typeof v === "string") &&
    (p.accuracy === null || (Number.isFinite(p.accuracy) && p.accuracy >= 0)) &&
    validLocation(p.lat, p.lng)
  );
}

export function isFieldWalk(value: unknown): value is FieldWalk {
  const walk = value as Partial<FieldWalk> | null;
  return (
    typeof walk?.id === "string" &&
    typeof walk.legId === "string" &&
    typeof walk.name === "string" &&
    (walk.route === undefined || walk.route === "loop" || walk.route === "point-to-point") &&
    Array.isArray(walk.points) &&
    walk.points.every(isStop)
  );
}

export function readWalk(store: Storage = localStorage): FieldWalk | null {
  const raw = store.getItem(KEY);
  if (raw === null) return null;
  const walk: unknown = JSON.parse(raw);
  if (!isFieldWalk(walk)) throw new Error("Unreadable local walk");
  return walk;
}

/** Don't replace a newer walk saved by a second tab, including after a slow network request. */
export function writeWalk(
  previous: FieldWalk | null,
  next: FieldWalk | null,
  store: Storage = localStorage,
) {
  const stored = store.getItem(KEY);
  if (stored !== (previous ? JSON.stringify(previous) : null))
    throw new Error("The walk changed in another tab. Reload to see the latest copy.");
  if (next) store.setItem(KEY, JSON.stringify(next));
  else store.removeItem(KEY);
}

export function hasWalk() {
  try {
    return Boolean(readWalk());
  } catch {
    return false;
  }
}
