import type { TrackContent } from "@riddles/bundle-schema";
import type { TrailArchive } from "./backup/archive.ts";

/** Typed calls to the console API (same origin, cookie-authenticated). */

export interface Issue {
  path: string;
  message: string;
}
export interface ValidationReport {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
}
export interface EditorTrack {
  trackId: string;
  slug: string;
  publishedVersion: number | null;
  hasDraft: boolean;
  name: Record<string, string | undefined>;
}
export interface LeaderboardRow {
  sessionId: string;
  teamName: string;
  score: number;
  playTimeMs: number;
  hidden: boolean;
  finishedAt: string;
}

class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const changes = new EventTarget();
export function onTrailChange(listener: () => void) {
  changes.addEventListener("saved", listener);
  return () => changes.removeEventListener("saved", listener);
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    // Bodyless requests such as validate and publish must not advertise a JSON document.
    headers:
      init?.body == null ? init?.headers : { "content-type": "application/json", ...init.headers },
    credentials: "same-origin",
  });
  if (!response.ok) {
    let message = response.statusText;
    try {
      message = ((await response.json()) as { error?: string }).error ?? message;
    } catch {
      // non-JSON error
    }
    throw new ApiError(response.status, message);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

async function save<T>(path: string, init: RequestInit) {
  const result = await call<T>(path, init);
  changes.dispatchEvent(new Event("saved"));
  return result;
}

export const api = {
  isApiError: (error: unknown): error is ApiError => error instanceof ApiError,
  session: () => call<{ authed: boolean }>("/console-api/session"),
  login: (password: string) =>
    call<{ ok: true }>("/console-api/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  logout: () => call<{ ok: true }>("/console-api/logout", { method: "POST" }),
  tracks: () => call<{ tracks: EditorTrack[] }>("/console-api/tracks").then((r) => r.tracks),
  backup: (signal: AbortSignal) =>
    call<TrailArchive>("/console-api/backups", { cache: "no-store", signal }),
  importTrails: (archive: TrailArchive) =>
    save<{ tracks: { trackId: string; slug: string }[] }>("/console-api/import", {
      method: "POST",
      body: JSON.stringify(archive),
    }),
  createTrack: (name: string) =>
    save<{ trackId: string; slug: string }>("/console-api/tracks", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  saveWalk: (content: TrackContent) =>
    save<{ trackId: string; slug: string }>("/console-api/walks", {
      method: "POST",
      body: JSON.stringify({ content }),
    }),
  track: (id: string) =>
    call<{ content: TrackContent }>(`/console-api/tracks/${encodeURIComponent(id)}`).then(
      (r) => r.content,
    ),
  saveDraft: (id: string, content: TrackContent) =>
    save<{ ok: true }>(`/console-api/tracks/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify({ content }),
    }),
  validate: (id: string) =>
    call<ValidationReport>(`/console-api/tracks/${encodeURIComponent(id)}/validate`, {
      method: "POST",
    }),
  publish: (id: string) =>
    save<{ version: number; warnings: Issue[] }>(
      `/console-api/tracks/${encodeURIComponent(id)}/publish`,
      { method: "POST" },
    ),
  leaderboard: (id: string) =>
    call<{ entries: LeaderboardRow[] }>(
      `/console-api/tracks/${encodeURIComponent(id)}/leaderboard`,
    ).then((r) => r.entries),
  setHidden: (sessionId: string, hidden: boolean) =>
    call<{ ok: true }>(`/console-api/leaderboard/${encodeURIComponent(sessionId)}/hide`, {
      method: "POST",
      body: JSON.stringify({ hidden }),
    }),
};
