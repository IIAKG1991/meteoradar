import { expect, it } from "vitest";
import { resolveLocation } from "../src/location";
const catalog = [
  { id: "moscow", cityId: "moscow" },
  { id: "spb", cityId: "spb" },
  { id: "new-okrug", cityId: "moscow" },
  { id: "spb-district", cityId: "spb" },
];
const confirmed = {
  from: "old-district",
  to: "new-okrug",
  verified: true,
  provenance: {
    source: "fixture:official-act",
    revision: "fixture-revision",
    effectiveDate: "2026-01-01",
  },
};
it("preserves every current ID before considering legacy mappings", () => {
  for (const { id } of catalog)
    expect(resolveLocation(id, catalog, [confirmed])).toEqual({
      id,
      reason: "current",
    });
});
it("migrates only an explicit verified Moscow parent and is idempotent", () => {
  const result = resolveLocation("old-district", catalog, [confirmed]);
  expect(result).toEqual({ id: "new-okrug", reason: "migrated" });
  expect(resolveLocation(result.id, catalog, [confirmed])).toEqual({
    id: "new-okrug",
    reason: "current",
  });
});
it("falls back rather than guessing unknown, malformed or unconfirmed mappings", () => {
  for (const value of [
    null,
    undefined,
    {},
    123,
    "",
    " old-district",
    "unknown",
    "__proto__",
  ])
    expect(resolveLocation(value, catalog, [confirmed])).toEqual({
      id: "moscow",
      reason: "fallback",
    });
  for (const mapping of [
    { ...confirmed, verified: false },
    { ...confirmed, provenance: { ...confirmed.provenance, source: "" } },
    { ...confirmed, provenance: { ...confirmed.provenance, revision: "" } },
    {
      ...confirmed,
      provenance: { ...confirmed.provenance, effectiveDate: "" },
    },
    { ...confirmed, to: "missing" },
    { ...confirmed, to: "spb-district" },
    { ...confirmed, to: "moscow" },
  ])
    expect(resolveLocation("old-district", catalog, [mapping])).toEqual({
      id: "moscow",
      reason: "fallback",
    });
  expect(
    resolveLocation("old-district", catalog, [confirmed, confirmed]),
  ).toEqual({ id: "moscow", reason: "fallback" });
});

it("migrates all 132 saved Moscow children to the twelve actual parent IDs", async () => {
  const metadata = (
    await import("../data/geography/raw/children-metadata.json")
  ).default;
  const parents = JSON.parse(metadata.body).elements.filter(
    (p: { tags: { official_status: string } }) =>
      p.tags.official_status === "ru:внутригородской округ",
  );
  expect(parents).toHaveLength(12);
  let count = 0;
  for (const parent of parents) {
    for (const child of parent.members.filter(
      (m: { type: string }) => m.type === "relation",
    )) {
      count++;
      expect(resolveLocation("osm-" + child.ref)).toEqual({
        id: "osm-" + parent.id,
        reason: "migrated",
      });
    }
  }
  expect(count).toBe(132);
  const { LOCATIONS } = await import("../src/weather");
  expect(LOCATIONS).toHaveLength(32);
  for (const { id } of LOCATIONS)
    expect(resolveLocation(id)).toEqual({ id, reason: "current" });
});
