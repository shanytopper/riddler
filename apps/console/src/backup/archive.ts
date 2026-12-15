import type { TrackContent } from "@riddles/bundle-schema";

export interface TrailEntry {
  draft: TrackContent | null;
  published: TrackContent | null;
  publishedVersion: number | null;
}

export interface TrailArchive {
  format: "riddles-trails";
  version: 1;
  exportedAt: string;
  trails: TrailEntry[];
}

export type Choice = "draft" | "published" | "skip";

// Only validate the fields needed for a safe preview here. The server checks both the
// envelope and the full content schema again before inserting any drafts.
function canPreview(doc: TrackContent | null): boolean {
  return Boolean(
    doc &&
    doc.schemaVersion === 1 &&
    typeof doc.trackId === "string" &&
    doc.trackId &&
    typeof doc.slug === "string" &&
    doc.name &&
    typeof doc.name === "object" &&
    Object.values(doc.name).every((v) => typeof v === "string") &&
    Array.isArray(doc.legs) &&
    doc.legs.length &&
    doc.legs.every((leg) => Array.isArray(leg?.stations)) &&
    Array.isArray(doc.media),
  );
}

export function parseArchive(input: unknown): TrailArchive {
  const file = input as Partial<TrailArchive> | null;
  if (file?.format !== "riddles-trails") throw new Error("Choose a Riddles trail or walk file.");
  if (file.version !== 1) throw new Error("This trail file version is unsupported.");
  if (
    typeof file.exportedAt !== "string" ||
    !Number.isFinite(Date.parse(file.exportedAt)) ||
    new Date(file.exportedAt).toISOString() !== file.exportedAt ||
    !Array.isArray(file.trails) ||
    !file.trails.length
  )
    throw new Error("This backup is empty or damaged.");

  const ids = new Set<string>();
  for (const row of file.trails) {
    const id = row?.draft?.trackId ?? row?.published?.trackId;
    if (
      !id ||
      ids.has(id) ||
      (row.draft !== null && !canPreview(row.draft)) ||
      (row.published === null
        ? row.publishedVersion !== null
        : !canPreview(row.published) ||
          row.published?.trackId !== id ||
          !Number.isSafeInteger(row.publishedVersion) ||
          (row.publishedVersion ?? 0) < 1)
    )
      throw new Error("This file has a damaged or repeated trail. Choose another copy.");
    ids.add(id);
  }
  return file as TrailArchive;
}

export function latest(entry: TrailEntry): TrackContent {
  return entry.draft ?? entry.published!;
}

export function trailName(doc: TrackContent) {
  return (
    doc.name.en?.trim() ||
    doc.name.he?.trim() ||
    Object.values(doc.name).find((v) => v?.trim()) ||
    doc.slug
  );
}

export function stationCount(doc: TrackContent) {
  return doc.legs.reduce((sum, leg) => sum + leg.stations.length, 0);
}

export function defaultChoice(entry: TrailEntry): Choice {
  return entry.draft ? "draft" : "published";
}

/** Send only explicitly selected content, never the discarded alternative or extra file fields. */
export function forImport(file: TrailArchive, choices: Choice[]): TrailArchive {
  const trails: TrailEntry[] = [];
  file.trails.forEach((entry, i) => {
    const choice = choices[i];
    if (choice === "skip") return;
    if (choice === "draft" && entry.draft)
      trails.push({ draft: entry.draft, published: null, publishedVersion: null });
    else if (choice === "published" && entry.published)
      trails.push({
        draft: null,
        published: entry.published,
        publishedVersion: entry.publishedVersion,
      });
    else throw new Error("Select an available version for each trail.");
  });
  if (!trails.length) throw new Error("Choose at least one trail.");
  const selected: TrailArchive = {
    format: "riddles-trails",
    version: 1,
    exportedAt: file.exportedAt,
    trails,
  };
  if (trails.length > 500 || new Blob([JSON.stringify(selected)]).size > 10 * 1024 * 1024)
    throw new Error("Import up to 500 trails and 10 MB at a time. Select fewer trails.");
  return selected;
}

export function downloadFile(contents: string, label: string, timestamp: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `riddles-${label.replace(/[^a-z0-9-]/gi, "-").slice(0, 64)}-${timestamp.slice(0, 19).replace(/:/g, "-")}Z.json`;
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
