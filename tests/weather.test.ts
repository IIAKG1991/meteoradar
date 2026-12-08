import { describe, it, expect } from "vitest";
import {
  summary,
  circularWind,
  dayBounds,
  dailyModel,
  normalizeModels,
  normalizeAux,
  buildUrls,
  LOCATIONS,
  hourlySummary,
  nearestHours,
  dailySummary,
  pressure,
} from "../src/weather";
import forecast from "./fixtures/moscow-forecast.json";
import aux from "./fixtures/moscow-gfs.json";
import spb from "./fixtures/spb-forecast.json";
import { readFileSync } from "node:fs";
const fetchedAt = "2026-12-02T15:00:00.000Z";
describe("independent scalar and direction oracles", () => {
  it.each([
    [[8, 2, null, 4], 4, 2, 8, 3],
    [[8, 2, 6, 4], 5, 2, 8, 4],
    [[0, null], 0, 0, 0, 1],
    [[null, null], null, null, null, 0],
  ] as const)("summary %j", (values, median, min, max, n) => {
    expect(summary([...values])).toEqual({ median, min, max, n });
  });
  it("uses circular degrees, suppresses calm and cancellation, equal family votes", () => {
    expect(
      circularWind([
        { speed: 2, direction: 359 },
        { speed: 2, direction: 1 },
      ]).direction,
    ).toBeCloseTo(0);
    expect(
      circularWind([
        { speed: 1, direction: 0 },
        { speed: 3, direction: 90 },
      ]).direction,
    ).toBeCloseTo(45);
    expect(
      circularWind([
        { speed: 0, direction: 180 },
        { speed: 2, direction: 90 },
      ]),
    ).toMatchObject({ direction: 90, n: 2, vectorN: 1 });
    expect(
      circularWind([
        { speed: 2, direction: 90 },
        { speed: 2, direction: 270 },
      ]).direction,
    ).toBeNull();
    expect(circularWind([{ speed: 0, direction: 90 }]).direction).toBeNull();
  });
});
describe("real contract", () => {
  it.each([forecast, spb])(
    "normalizes 3 families and 169 UTC samples with metadata",
    (raw) => {
      const p = normalizeModels(raw, fetchedAt);
      expect(p.models).toHaveLength(3);
      for (const m of p.models) {
        expect(m.hours).toHaveLength(169);
        expect(m.hours[0].time).toBe("2026-12-01T21:00:00.000Z");
        expect(m.hours[0].values.temperature_2m).not.toBeNull();
        expect(m.grid.latitude).toBeTypeOf("number");
      }
      expect(p.issuedAt).toBeNull();
      expect(p.fetchedAt).toBe(fetchedAt);
    },
  );
  it("keeps GEFS probability separate from GFS current and its 900 second interval", () => {
    const p = normalizeAux(aux, fetchedAt);
    expect(p.current?.intervalSeconds).toBe(900);
    expect(p.current?.source).toBe("GFS");
    expect(p.probability?.source).toBe("GEFS");
    expect(p.probability?.hours).toHaveLength(169);
    expect(p.current?.values.temperature_2m).toBe(aux.current.temperature_2m);
  });
  it("validates units, timestamps and array shape without silently shifting samples", () => {
    expect(() =>
      normalizeModels(
        {
          ...forecast,
          hourly_units: {
            ...forecast.hourly_units,
            temperature_2m_ecmwf_ifs025: "K",
          },
        },
        fetchedAt,
      ),
    ).toThrow();
    expect(() =>
      normalizeModels(
        { ...forecast, hourly: { ...forecast.hourly, time: ["bad"] } },
        fetchedAt,
      ),
    ).toThrow();
    expect(() =>
      normalizeModels(
        {
          ...forecast,
          hourly: { ...forecast.hourly, temperature_2m_ecmwf_ifs025: [1] },
        },
        fetchedAt,
      ),
    ).toThrow();
  });
  it("preserves missing individual models/fields and nulls", () => {
    const raw = structuredClone(forecast);
    raw.hourly.temperature_2m_ecmwf_ifs025[0] = null as unknown as number;
    const p = normalizeModels(raw, fetchedAt);
    expect(p.models[0].hours[0].values.temperature_2m).toBeNull();
    expect(
      hourlySummary(p.models, p.models[0].hours[0].time).temperature_2m.n,
    ).toBe(2);
  });
  it("builds exactly two fixed requests for calendar 169 points", () => {
    const urls = buildUrls(LOCATIONS[0], new Date(fetchedAt));
    expect(urls).toHaveLength(2);
    expect(urls[0].origin).toBe("https://api.open-meteo.com");
    expect(urls[0].searchParams.get("start_hour")).toBe("2026-12-02T00:00");
    expect(urls[0].searchParams.get("end_hour")).toBe("2026-12-09T00:00");
    expect(urls[1].pathname).toBe("/v1/gfs");
    expect(urls[1].searchParams.get("current")).toContain("precipitation");
  });
  it("selects 24 strictly future hourly boundaries, not previous hours", () => {
    const p = normalizeModels(forecast, fetchedAt);
    const hours = nearestHours(p.models, new Date("2026-12-02T09:30:00Z"));
    expect(hours).toHaveLength(24);
    expect(hours[0]).toBe("2026-12-02T10:00:00.000Z");
  });
});
describe("Moscow daily intervals", () => {
  it("uses [00,24) for instantaneous and (00,24] for previous-hour amounts", () => {
    expect(dayBounds("2026-12-02")).toEqual([
      "2026-12-01T21:00:00.000Z",
      "2026-12-02T21:00:00.000Z",
    ]);
    const model = normalizeModels(forecast, fetchedAt).models[0];
    for (let i = 0; i < model.hours.length; i++) {
      model.hours[i].values.precipitation = i === 0 ? 100 : i === 24 ? 5 : 1;
      model.hours[i].values.temperature_2m = i === 24 ? 100 : 2;
    }
    const day = dailyModel(model, "2026-12-02");
    expect(day.precipitation.value).toBe(28);
    expect(day.temperature_2m.value).toBe(2);
    expect(day.precipitation.count).toBe(24);
    model.hours[1].values.precipitation = null;
    expect(dailyModel(model, "2026-12-02").precipitation).toEqual({
      value: null,
      count: 23,
      expected: 24,
    });
  });
  it("contains no test fixture import in runtime", () => {
    for (const file of ["weather.ts", "worker.ts"])
      expect(readFileSync("src/" + file, "utf8")).not.toMatch(
        /fixtures|moscow-forecast/,
      );
  });
});

describe("full meteorology independent daily oracles", () => {
  it("aggregates within each family first, excludes incomplete days and duplicate votes", () => {
    const models = normalizeModels(forecast, fetchedAt).models;
    for (let m = 0; m < 3; m++)
      for (let i = 0; i < models[m].hours.length; i++) {
        const v = models[m].hours[i].values;
        v.temperature_2m =
          m === 2 ? 10 : m === 0 ? (i < 12 ? 0 : 10) : i < 12 ? 10 : 0;
        v.precipitation =
          (m === 0 && i === 1) ||
          (m === 1 && i === 2) ||
          (m === 2 && (i === 1 || i === 2))
            ? 10
            : 0;
      }
    expect(
      dailySummary([...models, models[0]], "2026-12-02").temperature_2m,
    ).toEqual({ median: 5, min: 5, max: 10, n: 3 });
    expect(dailySummary(models, "2026-12-02").precipitation).toEqual({
      median: 10,
      min: 10,
      max: 20,
      n: 3,
    });
    models[0].hours[1].values.precipitation = null;
    expect(dailySummary(models, "2026-12-02").precipitation).toEqual({
      median: 15,
      min: 10,
      max: 20,
      n: 2,
    });
  });
  it("converts MSL pressure without converting null into zero", () => {
    expect(pressure(1013.25, "mmHg")).toBeCloseTo(760, 2);
    expect(pressure(null, "mmHg")).toBeNull();
    expect(pressure(1000, "hPa")).toBe(1000);
  });
  it("per-variable N and one vote per family; all-null is no data", () => {
    const models = normalizeModels(forecast, fetchedAt).models,
      t = models[0].hours[0].time;
    for (const model of models)
      model.hours[0].values.relative_humidity_2m = null;
    expect(hourlySummary([...models, models[0]], t).temperature_2m.n).toBe(3);
    expect(hourlySummary(models, t).relative_humidity_2m).toEqual({
      median: null,
      min: null,
      max: null,
      n: 0,
    });
  });
});

it("distinguishes calm, missing and cancelled wind with independent data/vector counts", () => {
  expect(
    circularWind(
      [100, 200, 300].map((direction) => ({ speed: 0.05, direction })),
    ),
  ).toMatchObject({ direction: null, n: 3, vectorN: 0, state: "calm" });
  expect(circularWind([{ speed: null, direction: 100 }])).toMatchObject({
    n: 0,
    vectorN: 0,
    state: "missing",
  });
  expect(
    circularWind([
      { speed: 2, direction: 90 },
      { speed: 2, direction: 270 },
    ]),
  ).toMatchObject({ n: 2, vectorN: 2, state: "cancelled" });
});
it("preserves calm data counts in hourly and daily summaries", () => {
  const models = normalizeModels(forecast, fetchedAt).models;
  models.forEach((m, i) =>
    m.hours.forEach((h) => {
      h.values.wind_speed_10m = 0.05;
      h.values.wind_direction_10m = (i + 1) * 100;
    }),
  );
  expect(
    hourlySummary(models, models[0].hours[0].time).wind_direction_10m,
  ).toMatchObject({ n: 3, vectorN: 0, windState: "calm" });
  expect(dailySummary(models, "2026-12-03").wind_direction_10m).toMatchObject({
    n: 3,
    vectorN: 0,
    windState: "calm",
  });
});
