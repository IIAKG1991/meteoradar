import { z } from "zod";
import {
  FIELDS,
  LOCATIONS,
  GEOGRAPHY_VERSION,
  type Bundle,
  type Metric,
} from "./weather";
const valuesSchema = z.object(
  Object.fromEntries(
    FIELDS.map((k) => [k, z.number().finite().nullable()]),
  ) as Record<Metric, z.ZodNullable<z.ZodNumber>>,
);
const timestamp = z.string().datetime();
const gridSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
const provenance = {
  fetchedAt: timestamp,
  issuedAt: z.null(),
  provider: z.literal("Open-Meteo"),
  grid: gridSchema,
};
const bundleSchema = z.object({
  version: z.literal(1),
  location: z.object({
    id: z.string().refine((id) => LOCATIONS.some((l) => l.id === id)),
    geographyVersion: z.literal(GEOGRAPHY_VERSION),
  }),
  fetchedAt: timestamp,
  status: z.enum(["fresh", "partial", "stale"]),
  ageSeconds: z.number().nonnegative(),
  hourlyModels: z
    .object({
      ...provenance,
      models: z
        .array(
          z.object({
            id: z.enum(["ecmwf_ifs025", "icon_global", "gfs_global"]),
            name: z.string(),
            resolution: z.string(),
            grid: gridSchema,
            hours: z
              .array(z.object({ time: timestamp, values: valuesSchema }))
              .max(192),
          }),
        )
        .max(3),
    })
    .nullable(),
  current: z
    .object({
      ...provenance,
      source: z.literal("GFS"),
      time: timestamp,
      intervalSeconds: z.number().int().positive().max(3600),
      values: valuesSchema,
    })
    .nullable(),
  probability: z
    .object({
      ...provenance,
      source: z.literal("GEFS"),
      thresholdMm: z.literal(0.1),
      intervalSeconds: z.literal(3600),
      hours: z
        .array(
          z.object({
            time: timestamp,
            value: z.number().min(0).max(100).nullable(),
          }),
        )
        .max(192),
    })
    .nullable(),
  errors: z
    .array(
      z.object({
        product: z.enum(["hourlyModels", "auxiliary"]),
        code: z.string(),
        retryAfter: z.number().nonnegative().optional(),
      }),
    )
    .max(20),
});
function parseBundle(input: unknown, id: string): Bundle {
  const parsed = bundleSchema.parse(input);
  if (parsed.location.id !== id) throw Error("Mismatching location");
  return {
    ...parsed,
    location: LOCATIONS.find((l) => l.id === parsed.location.id)!,
  };
}
export class ApiError extends Error {
  constructor(
    message: string,
    public retryAt = 0,
  ) {
    super(message);
  }
}
export function setting(key: string, fallback: string) {
  try {
    return localStorage.getItem("meteoradar." + key) ?? fallback;
  } catch {
    return fallback;
  }
}
export function saveSetting(key: string, value: string) {
  try {
    localStorage.setItem("meteoradar." + key, value);
  } catch {
    /* Preferences are optional. */
  }
}
async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("meteoradar", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("forecast");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(Error("Storage blocked"));
  });
}
async function stored(id: string, value?: Bundle): Promise<Bundle | undefined> {
  if (typeof indexedDB === "undefined") return undefined;
  let db: IDBDatabase | undefined;
  try {
    db = await database();
    const connection = db;
    return await new Promise((resolve, reject) => {
      const tx = connection.transaction(
          "forecast",
          value ? "readwrite" : "readonly",
        ),
        store = tx.objectStore("forecast"),
        r = value
          ? store.put(value, GEOGRAPHY_VERSION + ":" + id)
          : store.get(GEOGRAPHY_VERSION + ":" + id);
      tx.oncomplete = () => resolve(value ?? r.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}
export async function fetchForecast(id: string): Promise<Bundle> {
  try {
    const r = await fetch(
      "/api/v1/forecast?locationId=" + encodeURIComponent(id),
      { signal: AbortSignal.timeout(20000) },
    );
    if (!r.ok) {
      const retry = Number(r.headers.get("Retry-After"));
      throw new ApiError(
        r.status === 429
          ? "429 · Лимит источника. Подождите перед обновлением."
          : "Источник временно недоступен. Попробуйте позже.",
        r.status === 429
          ? Date.now() +
              Math.max(60, Number.isFinite(retry) ? retry : 60) * 1000
          : 0,
      );
    }
    const data = parseBundle(await r.json(), id);
    await stored(id, data);
    return data;
  } catch (error) {
    const raw = await stored(id);
    let cached: Bundle | undefined;
    try {
      if (raw) cached = parseBundle(raw, id);
    } catch {
      /* Ignore corrupt persisted data. */
    }
    const age = cached
      ? Math.floor((Date.now() - Date.parse(cached.fetchedAt)) / 1000)
      : Infinity;
    if (
      cached?.version === 1 &&
      cached.location.id === id &&
      age >= 0 &&
      age <= 21600
    )
      return {
        ...cached,
        status: "stale",
        ageSeconds: age,
        errors: [
          ...cached.errors,
          { product: "hourlyModels", code: "offline_cache" },
        ],
      };
    throw error instanceof ApiError
      ? error
      : new ApiError(
          "Нет связи с источником. Сохранённый прогноз отсутствует или старше 6 часов.",
        );
  }
}
