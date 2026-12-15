import assert from "node:assert/strict";
import test from "node:test";
import { accuracyCircle } from "../src/walk/accuracyCircle.ts";
import { accuracyBand, distance } from "../src/walk/location.ts";

test("live fixes at the same pin resize the overlay in metres and use the reported band", () => {
  for (const accuracy of [40, 17, 5]) {
    for (const lat of [0, 32.5, -65]) {
      const pin = { lat, lng: 34.8, accuracy };
      const [feature] = accuracyCircle(pin).features;
      assert.ok(feature);
      assert.equal(feature.properties.color, accuracyBand(accuracy).color);
      const ring = feature.geometry.coordinates[0]!;
      assert.deepEqual(ring.at(-1), ring[0]);
      assert.ok(ring.length >= 33);
      for (const [lng, latitude] of ring) {
        const radius = distance(pin, { lat: latitude!, lng: lng!, accuracy: null });
        assert.ok(Math.abs(radius - accuracy) < 0.001);
      }
    }
  }
});

test("manual adjustment, deselection and unusable estimates clear the GPS overlay", () => {
  assert.deepEqual(accuracyCircle().features, []);
  for (const accuracy of [null, 0, NaN, -1, Infinity]) {
    assert.deepEqual(accuracyCircle({ lat: 0, lng: 0, accuracy }).features, []);
  }
});
