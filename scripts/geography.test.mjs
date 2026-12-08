import { test } from "node:test";
import console from "node:console";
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

test("all 30 administrative geometries are hash-verified, valid and unchanged from OSM", async () => {
  const { readFileSync } = await import("node:fs");
  const { gunzipSync } = await import("node:zlib");
  const { createHash } = await import("node:crypto");
  const { default: osm } = await import("osmtogeojson");
  const read = (p) => JSON.parse(readFileSync(p, "utf8"));
  const sources = [
      ...read("data/geography/okrug-sources.json"),
      ...read("data/geography/sources.json").filter((s) =>
        read("src/districts.json").locations.some(
          (l) => l.cityId === "spb" && l.relationId === s.id,
        ),
      ),
    ],
    map = read("public/geography/districts.json"),
    catalog = read("src/districts.json"),
    manifest = read("public/geography/manifest.json");
  assert.equal(
    createHash("sha256")
      .update(readFileSync("public/geography/districts.json"))
      .digest("hex"),
    manifest.geometrySha256,
  );
  assert.equal(map.features.length, 30);
  assert.equal(sources.length, 30);
  assert.equal(manifest.status, "reference");
  assert.equal(manifest.version, catalog.version);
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
    .map((p) => p.id)
    .sort((a, b) => a - b);
  assert.equal(moscowIds.length, 12);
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

test("reference topology: no self/cross-boundary intersections, sampled overlaps or misplaced legacy points", async () => {
  const { readFileSync } = await import("node:fs");
  const { gunzipSync } = await import("node:zlib");
  const { default: osm } = await import("osmtogeojson");
  const { default: intersections } =
    await import("geojson-polygon-self-intersections");
  const read = (p) => JSON.parse(readFileSync(p, "utf8"));
  const features = read("public/geography/districts.json").features;
  const catalog = read("src/districts.json");
  // The library reports floating-point near-endpoint hits even for identical
  // shared OSM vertices. Exact shared endpoints cannot be proper crossings.
  const properIntersections = (coordinates) =>
    intersections(
      {
        type: "Feature",
        properties: {},
        geometry: { type: "Polygon", coordinates },
      },
      (_pt, _r0, _e0, s0, t0, _u, _r1, _e1, s1, t1) =>
        ![s0, t0].some((a) =>
          [s1, t1].some((b) => a[0] === b[0] && a[1] === b[1]),
        ),
    ).filter(Boolean).length;
  assert.equal(
    properIntersections([square(0, 0, 1, 1), square(1, 0, 2, 1)]),
    0,
  );
  assert(properIntersections([square(0, 0, 2, 2), square(1, 1, 3, 3)]) > 0);
  const polygons = (g) =>
    g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  const bounds = (f) => {
    const points = polygons(f.geometry).flat(2);
    return [
      Math.min(...points.map((p) => p[0])),
      Math.min(...points.map((p) => p[1])),
      Math.max(...points.map((p) => p[0])),
      Math.max(...points.map((p) => p[1])),
    ];
  };
  const bboxes = features.map(bounds);
  const hits = (point, city) =>
    features.filter((f, i) => {
      const [x0, y0, x1, y1] = bboxes[i];
      return (
        f.properties.cityId === city &&
        point[0] >= x0 &&
        point[0] <= x1 &&
        point[1] >= y0 &&
        point[1] <= y1 &&
        booleanPointInPolygon(point, f, { ignoreBoundary: true })
      );
    });
  let samples = 0,
    covered = 0,
    crossIntersections = 0;
  for (const [i, f] of features.entries()) {
    const [x0, y0, x1, y1] = bboxes[i];
    const expected =
      f.properties.cityId === "moscow"
        ? [36.7, 55.1, 38, 56.1]
        : [29.4, 59.6, 30.8, 60.3];
    assert(
      x0 >= expected[0] &&
        y0 >= expected[1] &&
        x1 <= expected[2] &&
        y1 <= expected[3],
      f.properties.name,
    );
    for (const p of polygons(f.geometry))
      assert.equal(
        intersections({
          type: "Feature",
          properties: {},
          geometry: { type: "Polygon", coordinates: p },
        }).geometry.coordinates.length,
        0,
        f.properties.name,
      );
    for (let j = i + 1; j < features.length; j++) {
      if (f.properties.cityId !== features[j].properties.cityId) continue;
      const [a, b, c, d] = bboxes[j];
      if (x1 < a || c < x0 || y1 < b || d < y0) continue;
      for (const p of polygons(f.geometry))
        for (const q of polygons(features[j].geometry)) {
          const crossings = properIntersections([...p, ...q]);
          crossIntersections += crossings;
          assert.equal(
            crossings,
            0,
            f.properties.name + " / " + features[j].properties.name,
          );
        }
    }
  }
  for (const [city, box] of [
    ["moscow", [36.8, 55.14, 37.98, 56.03]],
    ["spb", [29.42, 59.63, 30.77, 60.25]],
  ]) {
    // ~0.6km longitude / 1.1km latitude: diagnostic sampling, not cadastral proof.
    for (let x = box[0] + 0.003; x < box[2]; x += 0.01)
      for (let y = box[1] + 0.003; y < box[3]; y += 0.01) {
        const match = hits([x, y], city);
        samples++;
        if (match.length) covered++;
        assert(match.length <= 1, "Overlapping interiors at " + [x, y]);
      }
  }
  let legacyPoints = 0;
  const legacyPolygons = [];
  for (const mapping of catalog.legacyParents) {
    const id = Number(mapping.from.slice(4));
    const data = JSON.parse(
      gunzipSync(readFileSync("data/geography/raw/" + id + ".json.gz")),
    );
    const original = osm(data, { flatProperties: false }).features.find(
      (f) => f.id === "relation/" + id,
    );
    legacyPolygons.push({ feature: original, bbox: bounds(original) });
    const point = prepareGeometry(original.geometry).point;
    const match = hits(point, "moscow");
    assert.deepEqual(
      match.map((f) => f.id),
      [mapping.to],
      "Legacy point belongs to its mapped okrug: " + id,
    );
    legacyPoints++;
  }
  assert.equal(legacyPoints, 132);
  let missingCoverage = 0,
    addedCoverage = 0;
  for (let x = 36.803; x < 37.98; x += 0.01)
    for (let y = 55.143; y < 56.03; y += 0.01) {
      const old = legacyPolygons.some(
        ({ feature, bbox: [a, b, c, d] }) =>
          x >= a &&
          x <= c &&
          y >= b &&
          y <= d &&
          booleanPointInPolygon([x, y], feature, { ignoreBoundary: true }),
      );
      const current = hits([x, y], "moscow").length > 0;
      if (old && !current) missingCoverage++;
      if (current && !old) addedCoverage++;
    }
  assert.equal(missingCoverage, 0, "Missing sampled legacy Moscow coverage");
  assert.equal(addedCoverage, 0, "Unexpected sampled added Moscow coverage");
  console.log(
    JSON.stringify({
      samples,
      covered,
      crossIntersections,
      legacyPoints,
      missingCoverage,
      addedCoverage,
      stepDegrees: 0.01,
    }),
  );
});
