import type { FieldWalk } from "../walk/model.ts";
import { isFieldWalk, writeWalk } from "../walk/storage.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A work in progress may lack a route, name or stations, or have a finish held for later. */
function checkedWalk(input: unknown): FieldWalk {
  if (!isFieldWalk(input)) throw new Error("This file contains an unreadable walk.");
  const { id, legId, name, route, points } = input;
  const ids = [id, legId, ...points.map((point) => point.id)].map((key) => key.toLowerCase());
  if (!ids.every((key) => UUID.test(key)) || new Set(ids).size !== ids.length)
    throw new Error("This walk contains invalid or repeated IDs.");
  for (const [index, point] of points.entries()) {
    if (
      (point.kind === "start" && index !== 0) ||
      (point.kind === "end" && index !== points.length - 1) ||
      point.notes.length > 500
    )
      throw new Error("Check the order and notes of the pins in this walk.");
  }
  // Copy only known fields in each direction. Keep exact coordinates and untrimmed notes.
  return {
    id,
    legId,
    name,
    ...(route && { route }),
    points: points.map(({ id, kind, lat, lng, accuracy, notes }) => ({
      id,
      kind,
      lat,
      lng,
      accuracy,
      notes,
    })),
  };
}

export function exportWalk(walk: FieldWalk): string {
  return JSON.stringify({ format: "riddles-walk", version: 1, walk: checkedWalk(walk) });
}

export function parseWalkFile(input: unknown): FieldWalk {
  const file = input as { format?: unknown; version?: unknown; walk?: unknown } | null;
  if (file?.format !== "riddles-walk" || file.version !== 1)
    throw new Error("Choose a supported Riddles walk file.");
  return checkedWalk(file.walk);
}

/** Start an independent walk. The original may already have been sent as a draft. */
export function restoreWalk(walk: FieldWalk, store: Storage = localStorage): void {
  const copy = checkedWalk(walk);
  copy.id = crypto.randomUUID();
  copy.legId = crypto.randomUUID();
  for (const point of copy.points) point.id = crypto.randomUUID();
  // Recheck storage at commit time in case another tab started a walk after preview.
  writeWalk(null, copy, store);
}
