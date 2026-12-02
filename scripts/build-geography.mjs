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
  moscow = meta("districts");
const spb = parents.filter(
  (e) => e.tags.official_status === "ru:внутригородской район",
);
const sources = read("data/geography/sources.json");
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
  assert.equal(latest.tags.admin_level, cityId === "moscow" ? "8" : "5");
  const parent =
    cityId === "moscow"
      ? parents.find((e) =>
          e.members.some((m) => m.type === "relation" && m.ref === rel.id),
        )
      : null;
  assert(cityId === "spb" || parent);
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
    parentRelationId: parent?.id ?? 337422,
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
  JSON.stringify({ version, locations }, null, 2) + "\n",
);
writeFileSync(
  "public/geography/manifest.json",
  JSON.stringify(
    {
      version,
      status: "provisional",
      license: "ODbL-1.0",
      attribution: "© OpenStreetMap contributors",
      licenseUrl: "https://www.openstreetmap.org/copyright",
      geometrySha256: hash(json + "\n"),
      selection:
        "Москва: дочерние relations уровня 8 из 12 округов города 102269; Санкт-Петербург: дочерние районы уровня 5 города 337422. Не официальная сверка.",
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
