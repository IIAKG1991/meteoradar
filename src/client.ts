import { z } from "zod";
import {
  FIELDS,
  scalar,
  LOCATIONS,
  GEOGRAPHY_VERSION,
  type Bundle,
  type Metric,
} from "./weather";
const valuesSchema = z.object(
  Object.fromEntries(
    FIELDS.map((k) => [k, z.unknown().transform((v) => scalar(v, k))]),
  ) as unknown as Record<Metric, z.ZodType<number | null>>,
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
            value: z
              .unknown()
              .transform((v) => scalar(v, "precipitation_probability")),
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
  if (parsed.current && !FIELDS.some((k) => parsed.current!.values[k] !== null))
    parsed.current = null;
  if (
    parsed.probability &&
    !parsed.probability.hours.some((h) => h.value !== null)
  )
    parsed.probability = null;
  const incomplete =
    !parsed.hourlyModels ||
    !parsed.current ||
    !parsed.probability ||
    parsed.hourlyModels.models.some((m) =>
      m.hours.some((h) => FIELDS.some((k) => h.values[k] === null)),
    ) ||
    FIELDS.some((k) => parsed.current!.values[k] === null) ||
    parsed.probability.hours.some((h) => h.value === null);
  return {
    ...parsed,
    status:
      parsed.status === "stale"
        ? "stale"
        : incomplete
          ? "partial"
          : parsed.status,
    location: LOCATIONS.find((l) => l.id === parsed.location.id)!,
  };
}
export class ApiError extends Error {
  constructor(
    message: string,
    public retryAt = 0,
    public delivery: DeliveryMetadata = {
      retryNotBefore: retryAt,
      degradationReasons: [],
    },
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
async function stored(id: string, value?: unknown): Promise<unknown> {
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

export type DeliveryMetadata = {
  retryNotBefore: number;
  degradationReasons: string[];
};
export type DeliveredBundle = Bundle & { delivery: DeliveryMetadata };
const deliverySchema = z.object({
  retryNotBefore: z.number().finite().min(0).max(8.64e15),
  degradationReasons: z.array(z.string()).max(24),
});
function deadline(header: string | null, now: number): number | undefined {
  if (!header?.trim()) return undefined;
  const h = header.trim();
  const value = /^\d+$/.test(h)
    ? now + Number(h) * 1000
    : /^[A-Za-z]{3}, .* GMT$/.test(h)
      ? Date.parse(h)
      : NaN;
  return Number.isFinite(value) && value <= 8.64e15
    ? Math.max(0, value > now ? value : 0)
    : undefined;
}
export async function fetchForecast(id: string): Promise<DeliveredBundle> {
  let cached: Bundle | undefined;
  let delivery: DeliveryMetadata = {
    retryNotBefore: 0,
    degradationReasons: [],
  };
  const raw = await stored(id);
  if (raw && typeof raw === "object") {
    const entry = raw as { bundle?: unknown; delivery?: unknown };
    const metadata = deliverySchema.safeParse(entry.delivery);
    if (metadata.success) delivery = metadata.data;
    try {
      cached = parseBundle(entry.bundle ?? raw, id);
    } catch {
      /* Ignore corrupt or old data, not a valid cooldown. */
    }
  }
  const fallback = (): DeliveredBundle | undefined => {
    const age = cached
      ? Math.max(
          cached.ageSeconds,
          Math.floor((Date.now() - Date.parse(cached.fetchedAt)) / 1000),
        )
      : Infinity;
    if (cached && Date.parse(cached.fetchedAt) <= Date.now() && age <= 21600)
      return { ...cached, status: "stale", ageSeconds: age, delivery };
  };
  if (delivery.retryNotBefore > Date.now()) {
    const data = fallback();
    if (data) return data;
    throw new ApiError(
      "Ограничение источника. Подождите перед обновлением.",
      delivery.retryNotBefore,
      delivery,
    );
  }
  try {
    const r = await fetch(
      "/api/v1/forecast?locationId=" + encodeURIComponent(id),
      { signal: AbortSignal.timeout(20000) },
    );
    const now = Date.now();
    const headerDeadline = deadline(r.headers.get("Retry-After"), now);
    delivery = {
      retryNotBefore: headerDeadline ?? 0,
      degradationReasons: [],
    };
    if (!r.ok) {
      delivery.degradationReasons = ["http_" + r.status];
      const body = bundleSchema
        .pick({ errors: true })
        .safeParse(await r.json().catch(() => undefined));
      if (body.success) {
        for (const e of body.data.errors) {
          delivery.degradationReasons.push(e.product + ":" + e.code);
          const t = now + (e.retryAfter ?? 0) * 1000;
          if (e.retryAfter !== undefined && Number.isFinite(t) && t <= 8.64e15)
            delivery.retryNotBefore = Math.max(
              delivery.retryNotBefore,
              t > now ? t : 0,
            );
        }
      }
      if (
        r.status === 429 &&
        headerDeadline === undefined &&
        !delivery.retryNotBefore
      )
        delivery.retryNotBefore = now + 60000;
      throw new ApiError(
        r.status === 429
          ? "429 · Лимит источника. Подождите перед обновлением."
          : "Источник временно недоступен. Попробуйте позже.",
        delivery.retryNotBefore,
        delivery,
      );
    }
    const data = parseBundle(await r.json(), id);
    delivery.degradationReasons = [
      ...(data.status === "fresh" ? [] : [data.status]),
      ...data.errors.map((e) => e.product + ":" + e.code),
    ];
    for (const e of data.errors)
      if (e.retryAfter !== undefined) {
        const t = now + e.retryAfter * 1000;
        if (Number.isFinite(t) && t <= 8.64e15)
          delivery.retryNotBefore = Math.max(delivery.retryNotBefore, t);
      }
    await stored(id, { bundle: data, delivery });
    return { ...data, delivery };
  } catch (error) {
    if (!(error instanceof ApiError))
      delivery.degradationReasons = ["network_or_invalid_response"];
    delivery = {
      ...delivery,
      degradationReasons: [...delivery.degradationReasons, "offline_cache"],
    };
    const data = fallback();
    if (!data)
      delivery.degradationReasons = delivery.degradationReasons.filter(
        (r) => r !== "offline_cache",
      );
    await stored(id, { bundle: cached ?? null, delivery });
    if (data) return data;
    throw error instanceof ApiError
      ? new ApiError(error.message, delivery.retryNotBefore, delivery)
      : new ApiError(
          "Нет связи с источником. Сохранённый прогноз отсутствует или старше 6 часов.",
          delivery.retryNotBefore,
          delivery,
        );
  }
}
