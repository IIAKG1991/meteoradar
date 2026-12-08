import { z } from "zod";

import districts from "./districts.json" with { type: "json" };
export const GEOGRAPHY_VERSION = districts.version;
export const CITIES = [
  { id: "moscow", name: "Москва", latitude: 55.7558, longitude: 37.6173 },
  { id: "spb", name: "Санкт-Петербург", latitude: 59.9343, longitude: 30.3351 },
] as const;
export const LOCATIONS = [
  ...CITIES.map((l) => ({
    ...l,
    cityId: l.id,
    geographyVersion: GEOGRAPHY_VERSION,
  })),
  ...districts.locations.map((l) => ({
    ...l,
    geographyVersion: GEOGRAPHY_VERSION,
  })),
];
export const DISTRICTS = districts.locations;
export const METRICS = {
  temperature_2m: { label: "Температура", unit: "°C" },
  apparent_temperature: { label: "Ощущается", unit: "°C" },
  relative_humidity_2m: { label: "Влажность", unit: "%" },
  pressure_msl: { label: "Давление на уровне моря", unit: "hPa" },
  wind_speed_10m: { label: "Ветер", unit: "m/s" },
  wind_direction_10m: { label: "Направление, откуда", unit: "°" },
  wind_gusts_10m: { label: "Порывы", unit: "m/s" },
  precipitation: { label: "Осадки за предыдущий час", unit: "mm" },
} as const;
export type Metric = keyof typeof METRICS;
export const FIELDS = Object.keys(METRICS) as Metric[];
export const FAMILIES = [
  {
    id: "ecmwf_ifs025",
    name: "ECMWF IFS",
    resolution: "0,25° · нативно 3/6 ч",
  },
  {
    id: "icon_global",
    name: "DWD ICON",
    resolution: "11–13 км по документации · нативно 1/3 ч",
  },
  {
    id: "gfs_global",
    name: "NOAA GFS",
    resolution: "0,11/0,25° по переменной · нативно 1/3 ч",
  },
] as const;
export type Values = Record<Metric, number | null>;
export type Hour = { time: string; values: Values };
export type Model = {
  id: string;
  name: string;
  resolution: string;
  grid: { latitude: number; longitude: number };
  hours: Hour[];
};
export type Provenance = {
  fetchedAt: string;
  issuedAt: null;
  provider: "Open-Meteo";
  grid: { latitude: number; longitude: number };
};
export type ModelsProduct = Provenance & { models: Model[] };
export type Current = Provenance & {
  source: "GFS";
  time: string;
  intervalSeconds: number;
  values: Values;
};
export type Probability = Provenance & {
  source: "GEFS";
  thresholdMm: 0.1;
  intervalSeconds: 3600;
  hours: { time: string; value: number | null }[];
};
export type ProductError = {
  product: "hourlyModels" | "auxiliary";
  code: string;
  retryAfter?: number;
};
export type Bundle = {
  version: 1;
  location: (typeof LOCATIONS)[number];
  fetchedAt: string;
  status: "fresh" | "partial" | "stale";
  ageSeconds: number;
  hourlyModels: ModelsProduct | null;
  current: Current | null;
  probability: Probability | null;
  errors: ProductError[];
};
type WindState = "missing" | "calm" | "cancelled" | "defined";
export type Summary = {
  vectorN?: number;
  windState?: WindState;
  median: number | null;
  min: number | null;
  max: number | null;
  n: number;
};
export function summary(values: readonly (number | null)[]): Summary {
  const v = values
      .filter((x): x is number => x !== null && Number.isFinite(x))
      .sort((a, b) => a - b),
    n = v.length;
  return n
    ? {
        median: n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2,
        min: v[0],
        max: v[n - 1],
        n,
      }
    : { median: null, min: null, max: null, n: 0 };
}
// Equal family votes; below 0.2 m/s direction is not meaningful. R<0.1 is cancellation.
export function circularWind(
  values: { speed: number | null; direction: number | null }[],
) {
  const available = values.filter(
    (x): x is { speed: number; direction: number } =>
      x.speed !== null &&
      Number.isFinite(x.speed) &&
      x.speed >= 0 &&
      x.direction !== null &&
      Number.isFinite(x.direction),
  );
  const n = available.length;
  const valid = available.filter((x) => x.speed >= 0.2);
  const vectorN = valid.length;
  if (!vectorN)
    return {
      direction: null,
      n,
      vectorN,
      resultant: 0,
      state: (n ? "calm" : "missing") as WindState,
    };
  const x =
      valid.reduce((s, v) => s + Math.cos((v.direction * Math.PI) / 180), 0) /
      vectorN,
    y =
      valid.reduce((s, v) => s + Math.sin((v.direction * Math.PI) / 180), 0) /
      vectorN;
  const resultant = Math.hypot(x, y),
    degrees = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return {
    direction: resultant < 0.1 ? null : degrees > 359.999999 ? 0 : degrees,
    n,
    vectorN,
    state: (resultant < 0.1 ? "cancelled" : "defined") as WindState,
    resultant,
  };
}
function windSummary(wind: ReturnType<typeof circularWind>): Summary {
  return {
    median: wind.direction,
    min: null,
    max: null,
    n: wind.n,
    vectorN: wind.vectorN,
    windState: wind.state,
  };
}
export function moscowDate(date: Date) {
  return new Date(date.getTime() + 10800000).toISOString().slice(0, 10);
}
export function dayBounds(day: string): [string, string] {
  const t = Date.parse(day + "T00:00:00+03:00");
  return [new Date(t).toISOString(), new Date(t + 86400000).toISOString()];
}
export function calendarDays(now: Date) {
  const date = moscowDate(now);
  return Array.from({ length: 7 }, (_, i) =>
    new Date(Date.parse(date) + i * 86400000).toISOString().slice(0, 10),
  );
}
export function buildUrls(
  location: (typeof LOCATIONS)[number],
  now: Date,
): [URL, URL] {
  const start = moscowDate(now),
    end = new Date(Date.parse(start) + 7 * 86400000).toISOString().slice(0, 10);
  const make = (path: string, models: string, hourly: string) => {
    const u = new URL("https://api.open-meteo.com/v1/" + path);
    u.search = new URLSearchParams({
      latitude: String(location.latitude),
      longitude: String(location.longitude),
      models,
      hourly,
      wind_speed_unit: "ms",
      timezone: "Europe/Moscow",
      start_hour: start + "T00:00",
      end_hour: end + "T00:00",
    }).toString();
    return u;
  };
  const forecast = make(
    "forecast",
    FAMILIES.map((m) => m.id).join(","),
    FIELDS.join(","),
  );
  const aux = make("gfs", "gfs_global", "precipitation_probability");
  aux.searchParams.set("current", FIELDS.join(","));
  return [forecast, aux];
}
const baseSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timezone: z.literal("Europe/Moscow"),
  utc_offset_seconds: z.literal(10800),
});
const hourlySchema = z.object({
  hourly: z.record(z.string(), z.array(z.unknown())),
  hourly_units: z.record(z.string(), z.string()),
});
function utc(time: unknown): string {
  if (typeof time !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(time))
    throw Error("Invalid timestamp");
  const d = new Date(time + ":00+03:00");
  if (
    !Number.isFinite(d.getTime()) ||
    new Date(d.getTime() + 10800000).toISOString().slice(0, 16) !== time
  )
    throw Error("Invalid timestamp");
  return d.toISOString();
}
function times(raw: ReturnType<typeof hourlySchema.parse>) {
  if (raw.hourly_units.time !== "iso8601") throw Error("Invalid time unit");
  const t = raw.hourly.time?.map(utc);
  if (!t || t.length < 1 || t.length > 192) throw Error("Invalid horizon");
  for (let i = 1; i < t.length; i++)
    if (Date.parse(t[i]) - Date.parse(t[i - 1]) !== 3600000)
      throw Error("Non-hourly timeline");
  return t;
}
export function scalar(
  value: unknown,
  field: Metric | "precipitation_probability",
): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (
    (field === "relative_humidity_2m" ||
      field === "precipitation_probability") &&
    (value < 0 || value > 100)
  )
    return null;
  if (
    (field === "wind_speed_10m" ||
      field === "wind_gusts_10m" ||
      field === "precipitation") &&
    value < 0
  )
    return null;
  if (field === "wind_direction_10m" && (value < 0 || value > 360)) return null;
  if (field === "pressure_msl" && value <= 0) return null;
  if (
    (field === "temperature_2m" || field === "apparent_temperature") &&
    value < -273.15
  )
    return null;
  return value;
}
function series(
  raw: ReturnType<typeof hourlySchema.parse>,
  key: string,
  field: Metric | "precipitation_probability",
  n: number,
) {
  const values = raw.hourly[key];
  if (values === undefined) return Array<number | null>(n).fill(null);
  if (values.length !== n) throw Error("Array length mismatch");
  const unit =
    field === "precipitation_probability" ? "%" : METRICS[field].unit;
  if (raw.hourly_units[key] !== unit) throw Error("Unit mismatch");
  return values.map((x) => scalar(x, field));
}
function provenance(raw: unknown, fetchedAt: string): Provenance {
  const b = baseSchema.parse(raw);
  return {
    provider: "Open-Meteo",
    fetchedAt,
    issuedAt: null,
    grid: { latitude: b.latitude, longitude: b.longitude },
  };
}
export function normalizeModels(
  input: unknown,
  fetchedAt: string,
): ModelsProduct {
  const base = provenance(input, fetchedAt),
    raw = hourlySchema.parse(input),
    t = times(raw);
  const models = FAMILIES.map((f) => {
    const columns = Object.fromEntries(
      FIELDS.map((k) => [k, series(raw, k + "_" + f.id, k, t.length)]),
    ) as Record<Metric, (number | null)[]>;
    return {
      ...f,
      grid: base.grid,
      hours: t.map((time, i) => ({
        time,
        values: Object.fromEntries(
          FIELDS.map((k) => [k, columns[k][i]]),
        ) as Values,
      })),
    };
  });
  return { ...base, models };
}
export function normalizeAux(
  input: unknown,
  fetchedAt: string,
): { current: Current | null; probability: Probability | null } {
  const base = provenance(input, fetchedAt);
  let current: Current | null = null,
    probability: Probability | null = null;
  // Current and probability share transport, not availability or temporal semantics.
  try {
    const raw = hourlySchema.parse(input),
      t = times(raw),
      p = series(
        raw,
        "precipitation_probability",
        "precipitation_probability",
        t.length,
      );
    probability = p.some((v) => v !== null)
      ? {
          ...base,
          source: "GEFS",
          thresholdMm: 0.1,
          intervalSeconds: 3600,
          hours: t.map((time, i) => ({ time, value: p[i] })),
        }
      : null;
  } catch {
    /* Preserve the independently valid current product. */
  }
  try {
    const c = z
      .object({
        current: z
          .object({
            time: z.string(),
            interval: z.number().int().positive().max(3600),
          })
          .catchall(z.unknown()),
        current_units: z.record(z.string(), z.string()),
      })
      .parse(input);
    if (
      c.current_units.time !== "iso8601" ||
      c.current_units.interval !== "seconds"
    )
      throw Error("Invalid current units");
    const values = Object.fromEntries(
      FIELDS.map((k) => {
        if (
          c.current[k] !== undefined &&
          c.current_units[k] !== METRICS[k].unit
        )
          throw Error("Current unit mismatch");
        return [k, scalar(c.current[k], k)];
      }),
    ) as Values;
    current = FIELDS.some((k) => values[k] !== null)
      ? {
          ...base,
          source: "GFS",
          time: utc(c.current.time),
          intervalSeconds: c.current.interval,
          values,
        }
      : null;
  } catch {
    /* Preserve the independently valid probability product. */
  }
  return { current, probability };
}
export function hourlySummary(
  models: Model[],
  time: string,
): Record<Metric, Summary> {
  const unique = models.filter(
    (m, i) => models.findIndex((other) => other.id === m.id) === i,
  );
  return Object.fromEntries(
    FIELDS.map((k) => [
      k,
      k === "wind_direction_10m"
        ? windSummary(
            circularWind(
              unique.map((m) => {
                const v = m.hours.find((h) => h.time === time)?.values;
                return {
                  speed: v?.wind_speed_10m ?? null,
                  direction: v?.wind_direction_10m ?? null,
                };
              }),
            ),
          )
        : summary(
            unique.map(
              (m) => m.hours.find((h) => h.time === time)?.values[k] ?? null,
            ),
          ),
    ]),
  ) as Record<Metric, Summary>;
}
export function nearestHours(models: Model[], now: Date) {
  return [...new Set(models.flatMap((m) => m.hours.map((h) => h.time)))]
    .filter((t) => Date.parse(t) > now.getTime())
    .sort()
    .slice(0, 24);
}
export type DailyValue = {
  wind?: ReturnType<typeof circularWind>;
  value: number | null;
  count: number;
  expected: 24;
};
export function dailyModel(
  model: Model,
  day: string,
): Record<Metric, DailyValue> {
  const [start, end] = dayBounds(day);
  return Object.fromEntries(
    FIELDS.map((k) => {
      // Gust is also a maximum of the previous hour, so it uses the right boundary.
      const interval = k === "precipitation" || k === "wind_gusts_10m";
      const hours = model.hours.filter((h) =>
        interval
          ? h.time > start && h.time <= end
          : h.time >= start && h.time < end,
      );
      const v = hours
        .map((h) => h.values[k])
        .filter((v): v is number => v !== null);
      const wind =
        k === "wind_direction_10m"
          ? circularWind(
              hours.map((h) => ({
                speed: h.values.wind_speed_10m,
                direction: h.values.wind_direction_10m,
              })),
            )
          : undefined;
      const count = wind ? wind.n : v.length;
      let value: number | null = null;
      if (count === 24) {
        if (k === "wind_direction_10m") value = wind!.direction;
        else if (k === "precipitation") value = v.reduce((s, x) => s + x, 0);
        else if (k === "wind_gusts_10m") value = Math.max(...v);
        else value = v.reduce((s, x) => s + x, 0) / 24;
      }
      return [
        k,
        { value, count, expected: 24 as const, ...(wind ? { wind } : {}) },
      ];
    }),
  ) as Record<Metric, DailyValue>;
}
export function dailySummary(
  models: Model[],
  day: string,
): Record<Metric, Summary> {
  const unique = models.filter(
      (m, i) => models.findIndex((other) => other.id === m.id) === i,
    ),
    days = unique.map((m) => dailyModel(m, day));
  return Object.fromEntries(
    FIELDS.map((k) => {
      if (k !== "wind_direction_10m")
        return [k, summary(days.map((d) => d[k].value))];
      const wind = circularWind(
        days.map((d) => ({
          speed: d.wind_speed_10m.value,
          direction: d.wind_direction_10m.value,
        })),
      );
      const complete = days.filter((d) => d.wind_direction_10m.count === 24);
      wind.n = complete.length;
      if (!wind.vectorN)
        wind.state = !wind.n
          ? "missing"
          : complete.every((d) => d.wind_direction_10m.wind?.state === "calm")
            ? "calm"
            : "cancelled";
      return [k, windSummary(wind)];
    }),
  ) as Record<Metric, Summary>;
}
export function pressure(value: number | null, unit: "hPa" | "mmHg") {
  return value === null ? null : unit === "mmHg" ? value * 0.750061683 : value;
}
