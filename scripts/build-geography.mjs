import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import console from "node:console";
import osmtogeojson from "osmtogeojson";
import { prepareGeometry } from "./geography.mjs";
const hash = (b) => createHash("sha256").update(b).digest("hex");
const read = (n) => JSON.parse(readFileSync(n, "utf8"));
const meta = (n) =>
  JSON.parse(read("data/geography/raw/" + n + "-metadata.json").body).elements;
const parents = meta("children"),
  moscow = parents.filter(
    (e) => e.tags.official_status === "ru:внутригородской округ",
  );
const spb = parents.filter(
  (e) => e.tags.official_status === "ru:внутригородской район",
);
assert.equal(moscow.length, 12);
assert.equal(spb.length, 18);
const sources = [
  ...read("data/geography/okrug-sources.json"),
  ...read("data/geography/sources.json").filter((s) =>
    spb.some((p) => p.id === s.id),
  ),
];
assert.equal(sources.length, 30);
const provenance = {
  source:
    "OSM children-metadata.json; membership 12/12 and 132/132 cross-checked against 384-РМ via cntd (Main)",
  revision: "saved OSM hierarchy 2026-12-02; reference use approved 2026-12-04",
  effectiveDate: "2026-12-02",
  legalAccuracy: false,
};
const legacyParents = moscow.flatMap((p) =>
  p.members
    .filter((m) => m.type === "relation")
    .map((m) => ({
      from: "osm-" + m.ref,
      to: "osm-" + p.id,
      verified: true,
      provenance,
    })),
);
assert.equal(legacyParents.length, 132);
assert.equal(new Set(legacyParents.map((m) => m.from)).size, 132);
assert.deepEqual(
  legacyParents.map((m) => m.from).sort(),
  meta("districts")
    .map((d) => "osm-" + d.id)
    .sort(),
);
assert.equal(new Set(sources.map((s) => s.id)).size, sources.length);
const features = [],
  locations = [];
let vertices = 0,
  holes = 0,
  multipolygons = 0;
for (const rel of [...moscow, ...spb]) {
  const source = sources.find((s) => s.id === rel.id);
  assert(source);
  const bytes = gunzipSync(
    readFileSync("data/geography/raw/" + rel.id + ".json.gz"),
  );
  assert.equal(hash(bytes), source.storedSha256);
  const raw = JSON.parse(bytes);
  const latest = raw.elements.find(
    (e) => e.type === "relation" && e.id === rel.id,
  );
  assert(latest);
  assert.equal(latest.tags.boundary, "administrative");
  const cityId = moscow.some((e) => e.id === rel.id) ? "moscow" : "spb";
  assert.equal(latest.tags.admin_level, "5");
  if (cityId === "moscow")
    assert.deepEqual(
      latest.members
        .filter((m) => m.type === "relation")
        .map((m) => m.ref)
        .sort((a, b) => a - b),
      rel.members
        .filter((m) => m.type === "relation")
        .map((m) => m.ref)
        .sort((a, b) => a - b),
    );
  const converted = osmtogeojson(raw, { flatProperties: false }).features.find(
    (f) => f.id === "relation/" + rel.id,
  );
  assert(
    converted && !converted.properties.tainted,
    "Incomplete relation " + rel.id,
  );
  const { geometry, point } = prepareGeometry(converted.geometry);
  const polys =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  holes += polys.reduce((n, p) => n + p.length - 1, 0);
  multipolygons += Number(geometry.type === "MultiPolygon");
  vertices += polys.flat(1).reduce((n, r) => n + r.length, 0);
  const location = {
    id: "osm-" + rel.id,
    name: latest.tags.name,
    cityId,
    latitude: point[1],
    longitude: point[0],
    relationId: rel.id,
    parentRelationId: cityId === "moscow" ? 102269 : 337422,
    territoryType: cityId === "moscow" ? "округ" : "район",
    adminLevel: latest.tags.admin_level,
    osmStatus: latest.tags.official_status ?? null,
  };
  locations.push(location);
  features.push({
    type: "Feature",
    id: location.id,
    properties: location,
    geometry,
  });
}
assert.equal(features.length, sources.length);
const geometry = { type: "FeatureCollection", features };
const json = JSON.stringify(geometry);
const version = "osm-" + hash(json).slice(0, 16);
mkdirSync("public/geography", { recursive: true });
writeFileSync("public/geography/districts.json", json + "\n");
writeFileSync(
  "src/districts.json",
  JSON.stringify({ version, locations, legacyParents }, null, 2) + "\n",
);
writeFileSync(
  "public/geography/manifest.json",
  JSON.stringify(
    {
      version,
      status: "reference",
      disclaimer:
        "Границы справочные, по данным OpenStreetMap; не предназначены для юридического определения границ",
      legalAccuracy: false,
      catalogProvenance: provenance,
      geometryProvenance: {
        source:
          "OSM full relations; Moscow retrieved 2026-12-04, SPb retained 2026-12-02",
        revision:
          "Per-relation version/timestamp in sources; not an atomic snapshot",
        effectiveDate: null,
        verification:
          "OSM validity, topology diagnostics and visual review; not cadastral verification",
      },
      hierarchySha256: hash(
        readFileSync("data/geography/raw/children-metadata.json"),
      ),
      migrationCount: legacyParents.length,
      license: "ODbL-1.0",
      attribution: "© OpenStreetMap contributors",
      licenseUrl: "https://www.openstreetmap.org/copyright",
      geometrySha256: hash(json + "\n"),
      selection:
        "Москва: 12 административных округов уровня 5 города 102269; Санкт-Петербург: 18 административных районов уровня 5 города 337422, не МО. Две городские опорные точки не входят в 30 территорий.",
      simplification:
        "None: original shared boundaries, components and holes preserved. No rounding.",
      counts: {
        moscow: moscow.length,
        spb: spb.length,
        vertices,
        holes,
        multipolygons,
      },
      sources,
    },
    null,
    2,
  ) + "\n",
);
console.log(version, {
  moscow: moscow.length,
  spb: spb.length,
  vertices,
  holes,
  multipolygons,
});
