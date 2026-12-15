import { useCallback, useEffect, useRef, useState } from "react";
import { api, onTrailChange } from "../api.ts";
import { parseArchive, type TrailArchive } from "./archive.ts";
import { rememberBackup } from "./history.ts";

const PAUSED = "riddles.operator.backups.paused";

function pausedHere() {
  try {
    return localStorage.getItem(PAUSED) === "yes";
  } catch {
    return false;
  }
}

/** Lives only for the signed-in session. A failed copy never changes the result of an edit. */
export function useTrailBackups() {
  const [current, setCurrent] = useState<TrailArchive | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState("");
  const [paused, setPaused] = useState(pausedHere);
  const pending = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setLoading(true);
    setProblem("");
    const timeout = setTimeout(() => request.abort(), 45000);
    try {
      const data = await api.backup(request.signal);
      if (request.signal.aborted) return;
      const archive =
        Array.isArray(data.trails) && data.trails.length === 0 ? data : parseArchive(data);
      setCurrent(archive);
      if (!pausedHere() && archive.trails.length) {
        try {
          await rememberBackup(archive);
        } catch {
          if (pending.current === request)
            setProblem(
              "This browser couldn't save a copy. Download a file to keep your trails safe.",
            );
        }
      }
    } catch {
      if (pending.current === request) {
        setCurrent(null);
        setProblem("Couldn't get the latest trails. You can still use earlier copies below.");
      }
    } finally {
      clearTimeout(timeout);
      if (pending.current === request) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const stop = onTrailChange(refresh);
    const preference = (e: StorageEvent) => {
      if (e.key === PAUSED || e.key === null) setPaused(pausedHere());
    };
    window.addEventListener("storage", preference);
    return () => {
      stop();
      window.removeEventListener("storage", preference);
      pending.current?.abort();
      pending.current = null;
    };
  }, [refresh]);

  function pause(value: boolean) {
    if (value) localStorage.setItem(PAUSED, "yes");
    else localStorage.removeItem(PAUSED);
    setPaused(value);
    if (!value) void refresh();
  }

  return { current, loading, problem, paused, pause, refresh };
}
export type BackupState = ReturnType<typeof useTrailBackups>;
