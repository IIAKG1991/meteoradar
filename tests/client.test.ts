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
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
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
it.each(["partial", "stale"])(
  "preserves %s delivery cooldown and original age",
  async (status) => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(fetchedAt) + 600000);
    vi.stubGlobal("fetch", async () =>
      Response.json(
        {
          ...bundle,
          status,
          ageSeconds: 600,
          errors: [
            { product: "auxiliary", code: "rate_limited", retryAfter: 120 },
          ],
        },
        { headers: { "Retry-After": "60" } },
      ),
    );
    const r = await fetchForecast("moscow");
    expect(r).toMatchObject({
      fetchedAt,
      ageSeconds: 600,
      delivery: { retryNotBefore: Date.now() + 120000 },
    });
    vi.restoreAllMocks();
  },
);
it("reads HTTP-date on 429 without cache", async () => {
  const now = Date.parse(fetchedAt);
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response("{}", {
        status: 429,
        headers: { "Retry-After": new Date(now + 90000).toUTCString() },
      }),
  );
  await expect(fetchForecast("moscow")).rejects.toMatchObject({
    retryAt: now + 90000,
  });
  vi.restoreAllMocks();
});

it.each(["garbage", "-1", "1.5", "", "Wed, 02 Dec 2020 15:00:00 GMT", "0"])(
  "ignores malformed or expired delivery headers: %s",
  async (header) => {
    vi.stubGlobal("fetch", async () =>
      Response.json(bundle, { headers: { "Retry-After": header } }),
    );
    expect((await fetchForecast("moscow")).delivery.retryNotBefore).toBe(0);
  },
);
it.each([
  ["2026", 2026000],
  ["garbage", 60000],
  ["0", 0],
  ["Wed, 02 Dec 2020 15:00:00 GMT", 0],
])(
  "handles 429 seconds, default and expired deadline: %s",
  async (header, delta) => {
    const now = Date.parse(fetchedAt);
    vi.spyOn(Date, "now").mockReturnValue(now);
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response("{}", {
          status: 429,
          headers: { "Retry-After": String(header) },
        }),
    );
    await expect(fetchForecast("moscow")).rejects.toMatchObject({
      retryAt: delta ? now + Number(delta) : 0,
    });
  },
);
it("preserves HTTP-date on successful partial delivery", async () => {
  const now = Date.parse(fetchedAt);
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.stubGlobal("fetch", async () =>
    Response.json(
      { ...bundle, status: "partial" },
      { headers: { "Retry-After": new Date(now + 90000).toUTCString() } },
    ),
  );
  expect((await fetchForecast("moscow")).delivery).toEqual({
    retryNotBefore: now + 90000,
    degradationReasons: ["partial"],
  });
});
it.each([429, 503])(
  "preserves structured retryAfter without header on HTTP %s",
  async (status) => {
    const now = Date.parse(fetchedAt);
    vi.spyOn(Date, "now").mockReturnValue(now);
    vi.stubGlobal("fetch", async () =>
      Response.json(
        {
          errors: [
            { product: "auxiliary", code: "rate_limited", retryAfter: 120 },
          ],
        },
        { status },
      ),
    );
    await expect(fetchForecast("moscow")).rejects.toMatchObject({
      retryAt: now + 120000,
      delivery: {
        degradationReasons: ["http_" + status, "auxiliary:rate_limited"],
      },
    });
  },
);
