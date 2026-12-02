import { it, expect, vi } from "vitest";
import { createHandler } from "../src/worker";
import forecast from "./fixtures/moscow-forecast.json";
import aux from "./fixtures/moscow-gfs.json";
function memoryCache() {
  const map = new Map<string, Response>();
  return {
    match: async (key: Request) => map.get(key.url)?.clone(),
    put: async (key: Request, r: Response) => {
      map.set(key.url, r.clone());
    },
  };
}
const request = (query = "locationId=moscow") =>
  new Request("http://localhost/api/v1/forecast?" + query);
const now = () => new Date("2026-12-02T15:00:00Z");
const good = vi.fn(async (input: URL) =>
  Response.json(input.pathname === "/v1/gfs" ? aux : forecast),
);
it("cold bundle takes two upstream requests; fresh cache zero; allows only catalog IDs", async () => {
  good.mockClear();
  const h = createHandler({ fetcher: good, cache: memoryCache(), now });
  expect((await h(request("locationId=https://evil.test"))).status).toBe(400);
  expect(good).not.toHaveBeenCalled();
  const r = await h(request());
  expect(r.status).toBe(200);
  const body = await r.json();
  expect(body.status).toBe("fresh");
  expect(body.hourlyModels.models).toHaveLength(3);
  expect(good).toHaveBeenCalledTimes(2);
  await h(request());
  expect(good).toHaveBeenCalledTimes(2);
  expect(r.headers.get("Content-Security-Policy")).toContain(
    "default-src 'self'",
  );
});
it("coalesces concurrent cold requests", async () => {
  good.mockClear();
  const h = createHandler({ fetcher: good, cache: memoryCache(), now });
  await Promise.all([h(request()), h(request())]);
  expect(good).toHaveBeenCalledTimes(2);
});
it("partial preserves healthy hourly product when auxiliary is rate limited", async () => {
  const h = createHandler({
    fetcher: async (url) =>
      url.pathname === "/v1/gfs"
        ? new Response("", { status: 429, headers: { "Retry-After": "120" } })
        : Response.json(forecast),
    cache: memoryCache(),
    now,
  });
  const r = await h(request());
  const b = await r.json();
  expect(r.status).toBe(200);
  expect(b.status).toBe("partial");
  expect(b.hourlyModels.models).toHaveLength(3);
  expect(b.current).toBeNull();
  expect(b.errors[0]).toMatchObject({
    product: "auxiliary",
    code: "rate_limited",
    retryAfter: 120,
  });
});
it("all rate limits return 429 and Retry-After; no retries", async () => {
  const fetcher = vi.fn(
    async () =>
      new Response("", { status: 429, headers: { "Retry-After": "90" } }),
  );
  const h = createHandler({ fetcher, cache: memoryCache(), now });
  const r = await h(request());
  expect(r.status).toBe(429);
  expect(r.headers.get("Retry-After")).toBe("90");
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("stale cache retains original fetched time, marked with age on upstream failure", async () => {
  let clock = new Date("2026-12-02T15:00:00Z");
  let fail = false;
  const h = createHandler({
    fetcher: async (url) => {
      if (fail) throw new Error("offline");
      return Response.json(url.pathname === "/v1/gfs" ? aux : forecast);
    },
    cache: memoryCache(),
    now: () => clock,
  });
  const first = await (await h(request())).json();
  clock = new Date("2026-12-02T16:00:00Z");
  fail = true;
  const b = await (await h(request())).json();
  expect(b.status).toBe("stale");
  expect(b.ageSeconds).toBe(3600);
  expect(b.hourlyModels.fetchedAt).toBe(first.hourlyModels.fetchedAt);
});
it("does not use cache older than six hours", async () => {
  let clock = now();
  let fail = false;
  const h = createHandler({
    fetcher: async (url) => {
      if (fail) throw new Error("offline");
      return Response.json(url.pathname === "/v1/gfs" ? aux : forecast);
    },
    cache: memoryCache(),
    now: () => clock,
  });
  await h(request());
  clock = new Date("2026-12-03T00:00:00Z");
  fail = true;
  expect((await h(request())).status).toBe(503);
});
it("times out a hung provider and rejects oversized and malformed JSON", async () => {
  const h = createHandler({
    fetcher: async () => new Promise<Response>(() => {}),
    cache: memoryCache(),
    now,
    timeoutMs: 10,
  });
  const r = await h(request());
  expect(r.status).toBe(503);
  expect((await r.json()).errors[0].code).toBe("timeout");
  for (const body of ["not json", "x".repeat(1_100_000)]) {
    const bad = createHandler({
      fetcher: async () => new Response(body),
      cache: memoryCache(),
      now,
    });
    expect((await bad(request())).status).toBe(503);
  }
});
it("does not accept arbitrary params or methods", async () => {
  const h = createHandler({ fetcher: good, cache: memoryCache(), now });
  expect((await h(request("locationId=moscow&latitude=1"))).status).toBe(400);
  expect((await h(new Request(request(), { method: "POST" }))).status).toBe(
    405,
  );
});
it("preserves GEFS probability when current is missing and vice versa", async () => {
  for (const field of ["current", "hourly"]) {
    const broken = { ...aux, [field]: undefined };
    const h = createHandler({
      fetcher: async (url) =>
        Response.json(url.pathname === "/v1/gfs" ? broken : forecast),
      cache: memoryCache(),
      now,
    });
    const b = await (await h(request())).json();
    expect(b.status).toBe("partial");
    expect(b[field === "current" ? "current" : "probability"]).toBeNull();
    expect(b[field === "current" ? "probability" : "current"]).not.toBeNull();
  }
});
it("missing model arrays are null, not an outage of other families", async () => {
  const raw = structuredClone(forecast);
  for (const key of Object.keys(raw.hourly))
    if (key.endsWith("_ecmwf_ifs025"))
      delete (raw.hourly as Record<string, unknown>)[key];
  const h = createHandler({
    fetcher: async (url) =>
      Response.json(url.pathname === "/v1/gfs" ? aux : raw),
    cache: memoryCache(),
    now,
  });
  const b = await (await h(request())).json();
  expect(b.status).toBe("partial");
  expect(b.hourlyModels.models[0].hours[0].values.temperature_2m).toBeNull();
  expect(b.hourlyModels.models[1].hours[0].values.temperature_2m).toBeTypeOf(
    "number",
  );
});
it("uses Worker-compatible manual redirects and refuses redirect responses", async () => {
  const fetcher = vi.fn(async (_url: URL, init?: RequestInit) => {
    expect(init?.redirect).toBe("manual");
    return new Response(null, {
      status: 302,
      headers: { Location: "https://example.invalid" },
    });
  });
  const h = createHandler({ fetcher, cache: memoryCache(), now });
  const r = await h(request());
  expect(r.status).toBe(503);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0][1]?.redirect).toBe("manual");
});
it("calls native Worker fetch without rebinding this to the dependency object", async () => {
  vi.resetModules();
  vi.stubGlobal("caches", { default: memoryCache() });
  vi.stubGlobal("fetch", async function (this: unknown, input: URL) {
    if (this !== undefined && this !== globalThis)
      throw Error("Illegal invocation");
    return Response.json(input.pathname === "/v1/gfs" ? aux : forecast);
  });
  try {
    const worker = (await import("../src/worker")).default;
    expect(
      (
        await worker.fetch(request(), {
          ASSETS: { fetch: async () => new Response("asset") },
        })
      ).status,
    ).toBe(200);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("uses real district point with versioned canonical cache and rejects arbitrary coordinates", async () => {
  const district = (await import("../src/districts.json")).default.locations[0];
  const keys: string[] = [];
  good.mockClear();
  const h = createHandler({
    fetcher: good,
    now,
    cache: {
      match: async (key) => {
        keys.push(key.url);
        return undefined;
      },
      put: async () => {},
    },
  });
  const r = await h(request("locationId=" + district.id));
  expect(r.status).toBe(200);
  expect((await r.json()).location.latitude).toBe(district.latitude);
  expect(good.mock.calls[0][0].searchParams.get("latitude")).toBe(
    String(district.latitude),
  );
  expect(keys[0]).toContain(
    (await import("../src/districts.json")).default.version,
  );
  expect(
    (await h(request("locationId=" + district.id + "&latitude=0"))).status,
  ).toBe(400);
});
