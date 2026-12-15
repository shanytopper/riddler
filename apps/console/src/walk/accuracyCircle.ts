import type { FeatureCollection, Polygon } from "geojson";
import { accuracyBand, type Fix } from "./location.ts";

const RAD = Math.PI / 180;
const EARTH_METRES = 6_371_000;

/** A true distance on the ground, so the overlay scales with the map at every zoom. */
export function accuracyCircle(pin?: Fix): FeatureCollection<Polygon, { color: string }> {
  if (!pin || pin.accuracy === null || !Number.isFinite(pin.accuracy) || pin.accuracy <= 0)
    return { type: "FeatureCollection", features: [] };

  const lat = pin.lat * RAD;
  const angle = pin.accuracy / EARTH_METRES;
  const ring: [number, number][] = [];
  // Travel the reported radius along each bearing, keeping longitudes near the pin
  // even if the circle straddles the antimeridian.
  for (let i = 0; i < 64; i++) {
    const bearing = (-i * 2 * Math.PI) / 64;
    const sinLat =
      Math.sin(lat) * Math.cos(angle) + Math.cos(lat) * Math.sin(angle) * Math.cos(bearing);
    const dLng = Math.atan2(
      Math.sin(bearing) * Math.sin(angle) * Math.cos(lat),
      Math.cos(angle) - Math.sin(lat) * sinLat,
    );
    ring.push([pin.lng + dLng / RAD, Math.asin(Math.min(1, Math.max(-1, sinLat))) / RAD]);
  }
  ring.push(ring[0]!);
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { color: accuracyBand(pin.accuracy).color },
        geometry: { type: "Polygon", coordinates: [ring] },
      },
    ],
  };
}
