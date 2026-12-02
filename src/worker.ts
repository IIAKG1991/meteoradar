import {
  buildUrls,
  LOCATIONS,
  GEOGRAPHY_VERSION,
  normalizeModels,
  normalizeAux,
  FIELDS,
  type Bundle,
  type ProductError,
} from "./weather";

const TTL = 1800,
  MAX_STALE = 21600,
  MAX_BODY = 1_000_000;
export const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
};
type CacheStore = {
  match: (key: Request) => Promise<Response | undefined>;
  put: (key: Request, response: Response) => Promise<void>;
};
type Dependencies = {
  fetcher: (url: URL, init?: RequestInit) => Promise<Response>;
  cache: CacheStore;
  now: () => Date;
  timeoutMs?: number;
};
class ProviderError extends Error {
  constructor(
    public code: string,
    public retryAfter?: number,
  ) {
    super(code);
  }
}
function json(
  value: unknown,
  status = 200,
  extra: Record<string, string> = {},
) {
  return Response.json(value, {
    status,
    headers: { ...SECURITY_HEADERS, "Cache-Control": "no-store", ...extra },
  });
}
async function boundedJSON(response: Response) {
  if (Number(response.headers.get("Content-Length")) > MAX_BODY)
    throw new ProviderError("oversized");
  const reader = response.body?.getReader();
  if (!reader) throw new ProviderError("invalid_response");
  let bytes = 0,
    text = "";
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY) throw new ProviderError("oversized");
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text) as unknown;
  } finally {
    await reader.cancel().catch(() => {});
  }
}
async function upstream(url: URL, deps: Dependencies) {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = async () => {
    const r = await deps.fetcher(url, {
      signal: abort.signal,
      headers: { Accept: "application/json" },
      redirect: "manual",
    });
    if (!r.ok) {
      const retry = r.headers.get("Retry-After");
      const seconds = retry
        ? Number.isFinite(Number(retry))
          ? Number(retry)
          : Math.ceil((Date.parse(retry) - deps.now().getTime()) / 1000)
        : undefined;
      throw new ProviderError(
        r.status === 429 ? "rate_limited" : "upstream_http",
        seconds === undefined || !Number.isFinite(seconds)
          ? undefined
          : Math.min(86400, Math.max(1, seconds)),
      );
    }
    return boundedJSON(r);
  };
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          abort.abort();
          reject(new ProviderError("timeout"));
        }, deps.timeoutMs ?? 8000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export function createHandler(deps: Dependencies) {
  const inflight = new Map<string, Promise<Response>>();
  async function load(
    location: (typeof LOCATIONS)[number],
    key: Request,
  ): Promise<Response> {
    const now = deps.now(),
      cachedResponse = await deps.cache.match(key).catch(() => undefined);
    let cached: Bundle | undefined;
    if (cachedResponse) {
      try {
        cached = (await cachedResponse.json()) as Bundle;
      } catch {
        /* A corrupt local cache is a miss. */
      }
    }
    const age = cached
      ? Math.max(
          0,
          Math.floor((now.getTime() - Date.parse(cached.fetchedAt)) / 1000),
        )
      : Infinity;
    if (cached && age < TTL) return json({ ...cached, ageSeconds: age });
    if (age > MAX_STALE) cached = undefined;
    const urls = buildUrls(location, now),
      fetchedAt = now.toISOString(),
      errors: ProductError[] = [];
    const results = await Promise.allSettled(
      urls.map((url) => upstream(url, deps)),
    );
    let hourlyModels: Bundle["hourlyModels"] = null,
      current: Bundle["current"] = null,
      probability: Bundle["probability"] = null;
    for (let i = 0; i < results.length; i++) {
      const product = i === 0 ? "hourlyModels" : "auxiliary";
      try {
        const r = results[i];
        if (r.status === "rejected") throw r.reason;
        if (i === 0) {
          hourlyModels = normalizeModels(r.value, fetchedAt);
          if (
            !hourlyModels.models.some((m) =>
              m.hours.some((h) => FIELDS.some((k) => h.values[k] !== null)),
            )
          ) {
            hourlyModels = null;
            throw new ProviderError("no_data");
          }
        } else {
          const aux = normalizeAux(r.value, fetchedAt);
          current = aux.current;
          probability = aux.probability;
          if (!current || !probability)
            errors.push({ product: "auxiliary", code: "partial_product" });
        }
      } catch (e) {
        errors.push({
          product,
          code: e instanceof ProviderError ? e.code : "invalid_or_unavailable",
          ...(e instanceof ProviderError && e.retryAfter
            ? { retryAfter: e.retryAfter }
            : {}),
        });
      }
    }
    let reused = false;
    if (cached) {
      if (!hourlyModels && cached.hourlyModels) {
        hourlyModels = cached.hourlyModels;
        reused = true;
      }
      if (!current && cached.current) {
        current = cached.current;
        reused = true;
      }
      if (!probability && cached.probability) {
        probability = cached.probability;
        reused = true;
      }
    }
    const retry = Math.max(0, ...errors.map((e) => e.retryAfter ?? 0));
    if (!hourlyModels && !current && !probability)
      return json(
        { error: "Прогноз временно недоступен", errors },
        errors.some((e) => e.code === "rate_limited") ? 429 : 503,
        retry ? { "Retry-After": String(retry) } : {},
      );
    const incomplete =
      hourlyModels?.models.some((m) =>
        m.hours.some((h) => FIELDS.some((k) => h.values[k] === null)),
      ) ||
      !hourlyModels ||
      !current ||
      FIELDS.some((k) => current.values[k] === null) ||
      !probability ||
      probability.hours.some((h) => h.value === null);
    const bundle: Bundle = {
      version: 1,
      location,
      fetchedAt: reused && cached ? cached.fetchedAt : fetchedAt,
      status: reused
        ? "stale"
        : errors.length || incomplete
          ? "partial"
          : "fresh",
      ageSeconds: reused ? age : 0,
      hourlyModels,
      current,
      probability,
      errors,
    };
    // Retain original age; never extend stale data by writing it back on errors.
    if (!reused)
      await deps.cache
        .put(
          key,
          Response.json(bundle, {
            headers: { "Cache-Control": `public, max-age=${MAX_STALE}` },
          }),
        )
        .catch(() => {});
    return json(bundle, 200, retry ? { "Retry-After": String(retry) } : {});
  }
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/v1/forecast")
      return json({ error: "Not found" }, 404);
    if (request.method !== "GET")
      return json({ error: "Method not allowed" }, 405, { Allow: "GET" });
    const location = LOCATIONS.find(
      (l) => l.id === url.searchParams.get("locationId"),
    );
    if (!location || url.searchParams.size !== 1)
      return json({ error: "Выберите точку из каталога" }, 400);
    const key = new Request(
      url.origin +
        "/api/v1/forecast?locationId=" +
        location.id +
        "&geography=" +
        GEOGRAPHY_VERSION,
    );
    let task = inflight.get(location.id);
    if (!task) {
      task = load(location, key);
      inflight.set(location.id, task);
    }
    try {
      return (await task).clone();
    } finally {
      if (inflight.get(location.id) === task) inflight.delete(location.id);
    }
  };
}
type Env = { ASSETS: { fetch: (request: Request) => Promise<Response> } };
let handler: ReturnType<typeof createHandler> | undefined;
export default {
  async fetch(request: Request, env: Env) {
    if (new URL(request.url).pathname.startsWith("/api/")) {
      handler ??= createHandler({
        fetcher: (url, init) => fetch(url, init),
        cache: (caches as unknown as { default: CacheStore }).default,
        now: () => new Date(),
      });
      return handler(request);
    }
    const original = await env.ASSETS.fetch(request),
      response = new Response(original.body, original);
    for (const [k, v] of Object.entries(SECURITY_HEADERS))
      response.headers.set(k, v);
    return response;
  },
};
