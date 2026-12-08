import assert from "node:assert/strict";
import polylabel from "polylabel";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { booleanValid } from "@turf/boolean-valid";
// Keep the shared OSM boundaries unchanged: independent simplification can open seams.
export function prepareGeometry(geometry) {
  assert(["Polygon", "MultiPolygon"].includes(geometry.type));
  assert(booleanValid(geometry), "Invalid source polygon");
  const polygons =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  for (const polygon of polygons)
    for (const ring of polygon) {
      assert(ring.length >= 4);
      assert.deepEqual(ring[0], ring.at(-1));
      assert(ring.every((p) => p.length === 2 && p.every(Number.isFinite)));
    }
  const candidates = polygons.map((p) => polylabel(p, 0.000001));
  const best = candidates.sort((a, b) => b.distance - a.distance)[0];
  const point = [best[0], best[1]];
  assert(
    booleanPointInPolygon(point, geometry, { ignoreBoundary: true }),
    "Point must be strictly inside",
  );
  return { geometry, point };
}
