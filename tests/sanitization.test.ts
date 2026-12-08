import { it, expect, vi, afterEach } from "vitest";
import {
  normalizeModels,
  normalizeAux,
  dailyModel,
  LOCATIONS,
} from "../src/weather";
import { fetchForecast } from "../src/client";
import forecast from "./fixtures/moscow-forecast.json";
import aux from "./fixtures/moscow-gfs.json";
const at = "2026-12-02T15:00:00.000Z";
afterEach(() => vi.unstubAllGlobals());
it("isolates exactly three invalid precipitation cells without losing models or other fields", () => {
  const raw = structuredClone(forecast);
  const expected = normalizeModels(raw, at);
  for (const i of [1, 2, 3]) {
    raw.hourly.precipitation_ecmwf_ifs025[i] = -0.03;
    expected.models[0].hours[i].values.precipitation = null;
  }
  expect(normalizeModels(raw, at)).toEqual(expected);
  const day = dailyModel(normalizeModels(raw, at).models[0], "2026-12-02");
  expect(day.precipitation.value).toBeNull();
  expect(day.precipitation.count).toBe(21);
});
it("sanitizes invalid types and physical ranges at both upstream and browser boundaries", async () => {
  const raw = structuredClone(forecast);
  const cells: unknown[] = ["3", true, {}, null, Infinity, -1];
  (raw.hourly.wind_speed_10m_ecmwf_ifs025 as unknown[]).splice(
    0,
    cells.length,
    ...cells,
  );
  const models = normalizeModels(raw, at);
  expect(
    models.models[0].hours.slice(0, 6).map((h) => h.values.wind_speed_10m),
  ).toEqual(Array(6).fill(null));
  const clean = normalizeModels(forecast, at);
  (clean.models[0].hours[0].values as Record<string, unknown>).pressure_msl = 0;
  vi.stubGlobal("fetch", async () =>
    Response.json({
      version: 1,
      location: LOCATIONS[0],
      fetchedAt: at,
      status: "fresh",
      ageSeconds: 9,
      hourlyModels: clean,
      ...normalizeAux(aux, at),
      errors: [],
    }),
  );
  const result = await fetchForecast("moscow");
  expect(
    result.hourlyModels?.models[0].hours[0].values.pressure_msl,
  ).toBeNull();
  expect(result.status).toBe("partial");
  expect(result.ageSeconds).toBe(9);
  expect(result.fetchedAt).toBe(at);
});
it("drops completely empty auxiliary products, not their independent sibling", () => {
  const raw = structuredClone(aux);
  for (const k of Object.keys(raw.current))
    if (k !== "time" && k !== "interval")
      (raw.current as Record<string, unknown>)[k] = null;
  expect(normalizeAux(raw, at).current).toBeNull();
  expect(normalizeAux(raw, at).probability).not.toBeNull();
  raw.hourly.precipitation_probability.fill(null as unknown as number);
  expect(normalizeAux(raw, at).probability).toBeNull();
});
it("preserves physical boundary values and sanitizes only invalid cells", async () => {
  const { scalar } = await import("../src/weather");
  for (const field of ["temperature_2m", "apparent_temperature"] as const) {
    expect(scalar(-273.15, field)).toBe(-273.15);
    expect(scalar(-273.16, field)).toBeNull();
    expect(scalar(-12, field)).toBe(-12);
  }
  for (const field of [
    "relative_humidity_2m",
    "precipitation_probability",
  ] as const) {
    for (const v of [0, 100]) expect(scalar(v, field)).toBe(v);
    for (const v of [-1, 101]) expect(scalar(v, field)).toBeNull();
  }
  for (const field of [
    "precipitation",
    "wind_speed_10m",
    "wind_gusts_10m",
  ] as const) {
    expect(scalar(0, field)).toBe(0);
    expect(scalar(-0.03, field)).toBeNull();
  }
  expect(scalar(360, "wind_direction_10m")).toBe(360);
  for (const v of [-1, 361]) expect(scalar(v, "wind_direction_10m")).toBeNull();
  for (const v of [0, -1]) expect(scalar(v, "pressure_msl")).toBeNull();
  for (const v of [
    "1",
    true,
    {},
    [],
    null,
    undefined,
    NaN,
    Infinity,
    -Infinity,
  ])
    expect(scalar(v, "temperature_2m")).toBeNull();
});
it("excludes a 23/24 precipitation day without affecting other aggregates", () => {
  const raw = structuredClone(forecast);
  raw.hourly.precipitation_ecmwf_ifs025[1] = -0.03;
  const model = normalizeModels(raw, at).models[0];
  expect(dailyModel(model, "2026-12-02").precipitation).toEqual({
    value: null,
    count: 23,
    expected: 24,
  });
  expect(dailyModel(model, "2026-12-02").temperature_2m).toEqual(
    dailyModel(normalizeModels(forecast, at).models[0], "2026-12-02")
      .temperature_2m,
  );
});
it("retains stale age and delivery metadata while sanitizing auxiliary cells in API", async () => {
  const payload = {
    version: 1,
    location: LOCATIONS[0],
    fetchedAt: at,
    status: "stale",
    ageSeconds: 1200,
    hourlyModels: normalizeModels(forecast, at),
    ...normalizeAux(aux, at),
    errors: [],
  };
  (payload.current!.values as Record<string, unknown>).relative_humidity_2m =
    true;
  (payload.probability!.hours[0] as { value: unknown }).value = 101;
  vi.stubGlobal("fetch", async () =>
    Response.json(payload, { headers: { "Retry-After": "60" } }),
  );
  const result = await fetchForecast("moscow");
  expect(result.current!.values.relative_humidity_2m).toBeNull();
  expect(result.probability!.hours[0].value).toBeNull();
  expect(result.probability!.hours.slice(1)).toEqual(
    payload.probability!.hours.slice(1),
  );
  expect(result.status).toBe("stale");
  expect(result.ageSeconds).toBe(1200);
  expect(result.fetchedAt).toBe(at);
  expect(result.delivery.retryNotBefore).toBeGreaterThan(Date.now());
});
