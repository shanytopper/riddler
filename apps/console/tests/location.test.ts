import assert from "node:assert/strict";
import { test } from "node:test";
import { locate, validLocation } from "../src/walk/location.ts";

const fake = (getCurrentPosition: Geolocation["getCurrentPosition"]) =>
  ({ getCurrentPosition }) as Geolocation;

const sample = (lat = 32.1, lng = 34.8, accuracy = 8, timestamp = Date.now()) =>
  ({ coords: { latitude: lat, longitude: lng, accuracy }, timestamp }) as GeolocationPosition;

test("validLocation includes zero and boundaries and rejects invalid coordinates", () => {
  assert.ok(validLocation(0, 0));
  assert.ok(validLocation(-90, 180));
  assert.ok(!validLocation(90.1, 0));
  assert.ok(!validLocation(0, -180.1));
  assert.ok(!validLocation(NaN, 1));
  assert.ok(!validLocation(1, Infinity));
});

test("a tap asks for one uncached high-accuracy fix and preserves its precision", async () => {
  let options: PositionOptions | undefined;
  const gps = fake((ok, _, opts) => {
    options = opts;
    ok(sample(0, -1, 53.5));
  });
  const fix = await locate(new AbortController().signal, gps);
  assert.deepEqual(fix, { lat: 0, lng: -1, accuracy: 53.5 });
  assert.deepEqual(options, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
});

test("invalid and stale fixes are rejected", async () => {
  const { signal } = new AbortController();
  for (const position of [sample(NaN), sample(0, 181), sample(0, 0, -5)]) {
    await assert.rejects(
      locate(
        signal,
        fake((ok) => ok(position)),
      ),
      /invalid location/,
    );
  }
  await assert.rejects(
    locate(
      signal,
      fake((ok) => ok(sample(0, 0, 5, Date.now() - 60000))),
    ),
    /outdated/,
  );
});

test("denial, unavailable location and timeout have distinct guidance", async () => {
  for (const [code, message] of [
    [1, /Allow location/],
    [2, /location services/],
    [3, /timed out/],
  ] as const) {
    const gps = fake((_, fail) => fail?.({ code } as GeolocationPositionError));
    await assert.rejects(locate(new AbortController().signal, gps), message);
  }
});

test("canceling a request ignores late fixes and prevents a new request with the same signal", async () => {
  const controller = new AbortController();
  let callback: PositionCallback | undefined;
  let calls = 0;
  const gps = fake((ok) => {
    callback = ok;
    calls++;
  });
  const result = locate(controller.signal, gps);
  controller.abort();
  callback?.(sample());
  await assert.rejects(result, { name: "AbortError" });
  await assert.rejects(locate(controller.signal, gps), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("a browser that never answers also times out", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const result = locate(
    new AbortController().signal,
    fake(() => {}),
  );
  t.mock.timers.tick(15001);
  await assert.rejects(result, /timed out/);
});
