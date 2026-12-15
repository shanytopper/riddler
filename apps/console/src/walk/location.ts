export type Fix = { lat: number; lng: number; accuracy: number | null };
export type GpsFix = Fix & { accuracy: number };

export const TARGET_METRES = 5;
const REFINE_MS = 8_000;

export function accuracyBand(metres: number) {
  if (metres <= TARGET_METRES) return { label: "Excellent", color: "#15803d" };
  if (metres <= 10) return { label: "Good", color: "#d7a000" };
  if (metres <= 20) return { label: "Approximate", color: "#dc6803" };
  return { label: "Poor", color: "#c12b23" };
}

export function distance(a: Fix, b: Fix) {
  const rad = Math.PI / 180;
  const hav =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(hav)));
}

export function validLocation(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180
  );
}

const TIMEOUT_MS = 15_000;
const MAX_AGE_MS = 10_000;

/** Show the first fix immediately. Only promote actual readings supported by another fix.
 * Never synthesize coordinates or shrink the uncertainty the phone reported. */
function stablePair(previous: GpsFix, next: GpsFix) {
  const better = previous.accuracy <= next.accuracy ? previous : next;
  const tolerance = Math.max(TARGET_METRES, Math.min(10, better.accuracy));
  return distance(previous, next) <= tolerance ? better : null;
}

/** One short, foreground-only measurement per tap. The caller cancels when the pin is locked. */
export function locate(
  signal: AbortSignal,
  gps: Geolocation | undefined = globalThis.navigator?.geolocation,
  onFix?: (fix: GpsFix) => void,
): Promise<GpsFix> {
  return new Promise((resolve, reject) => {
    let best: GpsFix | undefined;
    let previous: GpsFix | undefined;
    let lastTimestamp = -Infinity;
    let invalid: Error | undefined;
    let watch: number | undefined;
    let done = false;
    let deadline = Date.now() + TIMEOUT_MS;
    const watching = !!gps?.watchPosition && !!gps.clearWatch;
    const abort = () => fail(new DOMException("Location capture canceled.", "AbortError"));
    const timeout = () => {
      if (best) finish(best);
      else fail(invalid ?? new Error("Location timed out. Move into the open and try again."));
    };
    // Browser timeouts can exclude time spent waiting for permission.
    let timer = setTimeout(timeout, TIMEOUT_MS);
    function cleanup() {
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (watch !== undefined) gps?.clearWatch(watch);
    }
    function fail(error: Error) {
      if (done) return;
      cleanup();
      reject(error);
    }
    function finish(fix: GpsFix) {
      if (done) return;
      cleanup();
      resolve(fix);
    }
    function sample({ coords, timestamp }: GeolocationPosition) {
      if (done) return;
      const now = Date.now();
      if (now >= deadline) return timeout();
      const { latitude: lat, longitude: lng, accuracy } = coords;
      if (!validLocation(lat, lng) || !Number.isFinite(accuracy) || accuracy < 0) {
        invalid = new Error("The phone returned an invalid location. Try again.");
        if (!watching) fail(invalid);
        return;
      }
      if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > MAX_AGE_MS) {
        invalid = new Error("The phone returned an outdated location. Try again.");
        if (!watching) fail(invalid);
        return;
      }
      if (timestamp <= lastTimestamp) return;
      lastTimestamp = timestamp;
      const fix = { lat, lng, accuracy };
      if (!best || !previous) {
        best = previous = fix;
        clearTimeout(timer);
        deadline = now + REFINE_MS;
        timer = setTimeout(timeout, REFINE_MS);
        onFix?.(fix);
        if (!watching) finish(fix);
        return;
      }
      const supported = stablePair(previous, fix);
      previous = fix;
      // Ignore a new cluster outside the saved position's uncertainty. An operator
      // may already be heading to the next stop or the receiver may have jumped.
      if (!supported || distance(best, supported) > Math.max(TARGET_METRES, best.accuracy)) return;
      if (supported.accuracy < best.accuracy) {
        best = supported;
        onFix?.(best);
      }
      if (supported.accuracy <= TARGET_METRES) finish(best);
    }
    if (signal.aborted) return abort();
    if (!gps) return fail(new Error("Location is unavailable. Use HTTPS or enter coordinates."));
    signal.addEventListener("abort", abort, { once: true });
    function onError({ code }: Pick<GeolocationPositionError, "code">) {
      if (best) return finish(best);
      if (code === 1)
        return fail(new Error("Allow location in your browser settings and try again."));
      if (code === 3) return timeout();
      fail(new Error("No location found. Check location services and try again outdoors."));
    }
    const options = { enableHighAccuracy: true, maximumAge: 0, timeout: TIMEOUT_MS };
    try {
      if (watching) {
        watch = gps.watchPosition(sample, onError, options);
        // A synchronous callback can complete before the watch ID is returned.
        if (done) gps.clearWatch(watch);
      } else gps.getCurrentPosition(sample, onError, options);
    } catch {
      onError({ code: 1 });
    }
  });
}
