import assert from "node:assert/strict";
import { test } from "node:test";
import { accuracyBand, locate, validLocation, type GpsFix } from "../src/walk/location.ts";

const fake = (getCurrentPosition: Geolocation["getCurrentPosition"]) =>
  ({ getCurrentPosition }) as Geolocation;

const sample = (lat = 32.1, lng = 34.8, accuracy = 8, timestamp = Date.now()) =>
  ({ coords: { latitude: lat, longitude: lng, accuracy }, timestamp }) as GeolocationPosition;

function startWatch() {
  const controller = new AbortController();
  const fixes: GpsFix[] = [];
  const cleared: number[] = [];
  let success!: PositionCallback;
  let failure!: PositionErrorCallback;
  let options: PositionOptions | undefined;
  const gps: Geolocation = {
    getCurrentPosition: () => assert.fail("Expected a watch"),
    watchPosition(ok, fail, opts) {
      success = ok;
      failure = fail!;
      options = opts;
      return 0; // Zero is a valid watch handle.
    },
    clearWatch: (id) => cleared.push(id),
  };
  const result = locate(controller.signal, gps, (fix) => fixes.push(fix));
  return { controller, fixes, cleared, options, result, success, failure };
}

test("validLocation includes zero and boundaries and rejects invalid coordinates", () => {
  assert.ok(validLocation(0, 0));
  assert.ok(validLocation(-90, 180));
  assert.ok(!validLocation(90.1, 0));
  assert.ok(!validLocation(0, -180.1));
  assert.ok(!validLocation(NaN, 1));
  assert.ok(!validLocation(1, Infinity));
});

test("the fallback without watchPosition requests one uncached high-accuracy fix", async () => {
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

test("the four accuracy bands include their upper bounds and use distinct colors", () => {
  const bands = [
    [0, 5, "Excellent"],
    [5.01, 10, "Good"],
    [10.01, 20, "Approximate"],
    [20.01, 250, "Poor"],
  ] as const;
  const colors = new Set<string>();
  for (const [low, high, label] of bands) {
    const band = accuracyBand(low);
    assert.equal(band.label, label);
    assert.deepEqual(accuracyBand(high), band);
    colors.add(band.color);
  }
  assert.equal(colors.size, 4);
});

test("the first pin appears immediately and a supported 5 m reading ends the watch", async () => {
  const { success, options, fixes, cleared, result } = startWatch();
  const at = Date.now() - 500;
  assert.deepEqual(options, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  success(sample(32.1, 34.8, 17, at));
  assert.deepEqual(fixes, [{ lat: 32.1, lng: 34.8, accuracy: 17 }]);
  assert.deepEqual(cleared, []);
  success(sample(32.10002, 34.8, 5, at + 100));
  assert.deepEqual(cleared, [0]);
  assert.deepEqual(await result, { lat: 32.10002, lng: 34.8, accuracy: 5 });
  success(sample(32.10001, 34.8, 1, at + 200));
  assert.deepEqual(fixes[1], await result);
  assert.equal(fixes.length, 2);
});

test("a precise first reading still needs a second nearby sample to end early", async () => {
  const { success, fixes, cleared, result } = startWatch();
  const at = Date.now() - 500;
  success(sample(32, 35, 3.2, at));
  assert.deepEqual(cleared, []);
  success(sample(32.00001, 35, 4, at + 100));
  assert.deepEqual(cleared, [0]);
  assert.deepEqual(await result, { lat: 32, lng: 35, accuracy: 3.2 });
  assert.equal(fixes.length, 1);
});

test("stale, invalid, repeated and out-of-order readings cannot move a pin", async () => {
  const { success, fixes, result } = startWatch();
  const at = Date.now() - 500;
  success(sample(32, 35, 1, at - 60_000));
  success(sample(NaN, 35, 1, at - 100));
  assert.equal(fixes.length, 0);
  success(sample(32, 35, 17, at));
  success(sample(32, 35, 2, at));
  success(sample(32, 35, 1, at - 100));
  success(sample(32, 35, -1, at + 100));
  assert.equal(fixes.length, 1);
  success(sample(32.00001, 35, 4, at + 200));
  assert.equal((await result).accuracy, 4);
});

test("reject even a precise distant cluster and wait for support within the original area", async () => {
  const { success, fixes, cleared, result } = startWatch();
  const at = Date.now() - 500;
  success(sample(32, 35, 17, at));
  success(sample(32.001, 35, 1, at + 100));
  success(sample(32.00101, 35, 2, at + 200));
  success(sample(32.0001, 35, 3, at + 300));
  assert.deepEqual(cleared, []);
  assert.equal(fixes.length, 1);
  success(sample(32.00011, 35, 4, at + 400));
  assert.deepEqual(await result, { lat: 32.0001, lng: 35, accuracy: 3 });
  assert.equal(fixes.length, 2);
});

test("the eight-second window starts at the first fix and preserves the best reading", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100_000 });
  const { success, fixes, cleared, result } = startWatch();
  t.mock.timers.tick(14_000);
  success(sample(32, 35, 32));
  t.mock.timers.tick(2_000);
  success(sample(32.00001, 35, 7.6));
  t.mock.timers.tick(5_999);
  success(sample(32.00002, 35, 12));
  assert.deepEqual(cleared, []);
  t.mock.timers.tick(1);
  assert.deepEqual(cleared, [0]);
  assert.deepEqual(await result, { lat: 32.00001, lng: 35, accuracy: 7.6 });
  assert.deepEqual(
    fixes.map((f) => f.accuracy),
    [32, 7.6],
  );
});

test("an unanswered watch times out and stops listening", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { cleared, result } = startWatch();
  t.mock.timers.tick(15_000);
  await assert.rejects(result, /timed out/);
  assert.deepEqual(cleared, [0]);
});

test("canceling a watch clears it once and ignores delayed callbacks", async () => {
  const { controller, success, failure, fixes, cleared, result } = startWatch();
  success(sample(32, 35, 17, Date.now() - 500));
  controller.abort();
  success(sample(32, 35, 1));
  failure({ code: 2 } as GeolocationPositionError);
  await assert.rejects(result, { name: "AbortError" });
  assert.deepEqual(cleared, [0]);
  assert.equal(fixes.length, 1);
});

test("a location error after a reading preserves the pin and clears the watch", async () => {
  const { success, failure, cleared, result } = startWatch();
  success(sample(32, 35, 17));
  failure({ code: 2 } as GeolocationPositionError);
  assert.deepEqual(await result, { lat: 32, lng: 35, accuracy: 17 });
  assert.deepEqual(cleared, [0]);
});
