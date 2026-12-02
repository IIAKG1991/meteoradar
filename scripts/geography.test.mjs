import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareGeometry } from "./geography.mjs";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
const square = (a, b, c, d) => [
  [a, b],
  [c, b],
  [c, d],
  [a, d],
  [a, b],
];
test("point avoids holes and simplification retains all components and rings", () => {
  const geometry = {
    type: "MultiPolygon",
    coordinates: [
      [square(0, 0, 10, 10), square(2, 2, 8, 8)],
      [square(20, 20, 21, 21)],
    ],
  };
  const result = prepareGeometry(geometry);
  assert(
    booleanPointInPolygon(result.point, geometry, { ignoreBoundary: true }),
  );
  assert(
    booleanPointInPolygon(result.point, result.geometry, {
      ignoreBoundary: true,
    }),
  );
  assert.equal(result.geometry.coordinates.length, 2);
  assert.equal(result.geometry.coordinates[0].length, 2);
});
test("rejects incomplete or non-polygon geometry instead of inventing a boundary", () => {
  assert.throws(() =>
    prepareGeometry({
      type: "LineString",
      coordinates: [
        [0, 0],
        [1, 1],
      ],
    }),
  );
  assert.throws(() =>
    prepareGeometry({
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
      ],
    }),
  );
});

test("all shipped OSM sources are hash-verified and every district point is strictly inside the unchanged source geometry", async () => {
  const { readFileSync } = await import("node:fs");
  const { gunzipSync } = await import("node:zlib");
  const { createHash } = await import("node:crypto");
  const { default: osm } = await import("osmtogeojson");
  const read = (p) => JSON.parse(readFileSync(p, "utf8"));
  const sources = read("data/geography/sources.json"),
    map = read("public/geography/districts.json"),
    catalog = read("src/districts.json"),
    manifest = read("public/geography/manifest.json");
  assert.equal(
    createHash("sha256")
      .update(readFileSync("public/geography/districts.json"))
      .digest("hex"),
    manifest.geometrySha256,
  );
  assert.equal(map.features.length, sources.length);
  assert.equal(catalog.locations.length, sources.length);
  assert.equal(
    new Set(catalog.locations.map((l) => l.id)).size,
    sources.length,
  );
  for (const source of sources) {
    const body = gunzipSync(
      readFileSync(`data/geography/raw/${source.id}.json.gz`),
    );
    assert.equal(
      createHash("sha256").update(body).digest("hex"),
      source.storedSha256,
    );
    const data = JSON.parse(body),
      id = "osm-" + source.id;
    const original = osm(data, { flatProperties: false }).features.find(
      (f) => f.id === "relation/" + source.id,
    );
    assert(!original.properties.tainted);
    const feature = map.features.find((f) => f.id === id),
      location = catalog.locations.find((l) => l.id === id);
    assert(feature && location);
    assert.deepEqual(feature.geometry, original.geometry);
    assert(
      booleanPointInPolygon([location.longitude, location.latitude], feature, {
        ignoreBoundary: true,
      }),
    );
    assert.deepEqual(
      prepareGeometry(original.geometry).geometry,
      feature.geometry,
    );
  }
  const metadata = (n) =>
    JSON.parse(read(`data/geography/raw/${n}-metadata.json`).body).elements;
  const parents = metadata("children");
  const moscowIds = parents
    .filter((p) => p.tags.official_status === "ru:внутригородской округ")
    .flatMap((p) =>
      p.members.filter((m) => m.type === "relation").map((m) => m.ref),
    )
    .sort((a, b) => a - b);
  assert.deepEqual(
    catalog.locations
      .filter((l) => l.cityId === "moscow")
      .map((l) => l.relationId)
      .sort((a, b) => a - b),
    moscowIds,
  );
  const spb = metadata("relation-337422")[0]
    .members.filter((m) => m.type === "relation")
    .map((m) => m.ref)
    .sort((a, b) => a - b);
  assert.deepEqual(
    catalog.locations
      .filter((l) => l.cityId === "spb")
      .map((l) => l.relationId)
      .sort((a, b) => a - b),
    spb,
  );
});
