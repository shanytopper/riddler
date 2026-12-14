export type Fix = { lat: number; lng: number; accuracy: number | null };

export function validLocation(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180
  );
}

const TIMEOUT_MS = 15_000;
const MAX_AGE_MS = 10_000;

/** Request one fresh fix for a tap. A canceled browser callback must never place a later pin. */
export function locate(
  signal: AbortSignal,
  gps: Geolocation | undefined = globalThis.navigator?.geolocation,
): Promise<Fix> {
  return new Promise((resolve, reject) => {
    const abort = () => fail(new DOMException("Location capture canceled.", "AbortError"));
    const timeout = () => fail(new Error("Location timed out. Move into the open and try again."));
    // Browser timeouts can exclude time spent waiting for permission.
    const timer = setTimeout(timeout, TIMEOUT_MS);
    function cleanup() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
    function fail(error: Error) {
      cleanup();
      reject(error);
    }
    if (signal.aborted) return abort();
    if (!gps) return fail(new Error("Location is unavailable. Use HTTPS or enter coordinates."));
    signal.addEventListener("abort", abort, { once: true });
    const denied = () => fail(new Error("Allow location in your browser settings and try again."));
    try {
      gps.getCurrentPosition(
        ({ coords, timestamp }) => {
          if (signal.aborted) return;
          const { latitude: lat, longitude: lng, accuracy } = coords;
          if (!validLocation(lat, lng) || !Number.isFinite(accuracy) || accuracy < 0)
            return fail(new Error("The phone returned an invalid location. Try again."));
          if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > MAX_AGE_MS)
            return fail(new Error("The phone returned an outdated location. Try again."));
          cleanup();
          resolve({ lat, lng, accuracy });
        },
        ({ code }) => {
          if (code === 1) return denied();
          if (code === 3) return timeout();
          fail(new Error("No location found. Check location services and try again outdoors."));
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: TIMEOUT_MS },
      );
    } catch {
      denied();
    }
  });
}
