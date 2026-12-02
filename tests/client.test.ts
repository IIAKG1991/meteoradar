import { it, expect, vi, afterEach } from "vitest";
import { fetchForecast } from "../src/client";
import { normalizeModels, normalizeAux, LOCATIONS } from "../src/weather";
import forecast from "./fixtures/moscow-forecast.json";
import aux from "./fixtures/moscow-gfs.json";
const fetchedAt = "2026-12-02T15:00:00Z";
const bundle = {
  version: 1,
  location: LOCATIONS[0],
  fetchedAt,
  status: "fresh",
  ageSeconds: 0,
  hourlyModels: normalizeModels(forecast, fetchedAt),
  ...normalizeAux(aux, fetchedAt),
  errors: [],
};
afterEach(() => vi.unstubAllGlobals());
it("rejects malformed normalized API products instead of crashing the view", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ ...bundle, hourlyModels: { models: "not an array" } }),
  );
  await expect(fetchForecast("moscow")).rejects.toThrow();
});
it("rejects mismatching city response", async () => {
  vi.stubGlobal("fetch", async () => Response.json(bundle));
  await expect(fetchForecast("spb")).rejects.toThrow();
});
it("accepts full normalized contract and preserves null current", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ ...bundle, current: null, status: "partial" }),
  );
  const r = await fetchForecast("moscow");
  expect(r.current).toBeNull();
  expect(r.hourlyModels?.models).toHaveLength(3);
});
it("accepts a real district and rejects an obsolete geography version", async () => {
  const d = (await import("../src/districts.json")).default;
  const location = { ...d.locations[0], geographyVersion: d.version };
  vi.stubGlobal("fetch", async () => Response.json({ ...bundle, location }));
  expect((await fetchForecast(location.id)).location.id).toBe(location.id);
  vi.stubGlobal("fetch", async () =>
    Response.json({
      ...bundle,
      location: { ...location, geographyVersion: "obsolete" },
    }),
  );
  await expect(fetchForecast(location.id)).rejects.toThrow();
});
