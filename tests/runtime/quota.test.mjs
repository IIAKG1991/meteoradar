/* global Request, Response, URL, setTimeout */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const code = (
  await build({
    entryPoints: ["src/worker.ts"],
    bundle: true,
    format: "esm",
    platform: "browser",
    write: false,
  })
).outputFiles[0].text;
const forecast = await readFile("tests/fixtures/moscow-forecast.json", "utf8");
const auxiliary = await readFile("tests/fixtures/moscow-gfs.json", "utf8");
const geography = JSON.parse(
  await readFile("src/districts.json", "utf8"),
).version;
function make(
  persist,
  outboundService,
  limits = { minute: 4, hour: 4, day: 4 },
) {
  return new Miniflare({
    ...convertV4MiniflareOptions({
      workers: [
        {
          name: "meteoradar",
          modules: true,
          script: code,
          compatibilityDate: "2026-01-14",
          durableObjects: {
            UPSTREAM_BUDGET: { className: "UpstreamBudget", useSQLite: true },
          },
          bindings: { UPSTREAM_LIMITS: JSON.stringify(limits) },
          outboundService,
        },
      ],
    }),
    resourcePersistencePath: persist,
  });
}
async function stub(mf) {
  const ns = await mf.getDurableObjectNamespace("UPSTREAM_BUDGET");
  return ns.get(ns.idFromName("meteoradar-upstream-budget-v1"));
}
function req(body = { locationId: "moscow", geographyVersion: geography }) {
  return new Request("https://quota.internal/fetch-bundle", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
test("real workerd SQLite DO executes only two fixed fixture upstreams and persists exhaustion", async () => {
  const dir = await mkdtemp(join(tmpdir(), "quota-runtime-"));
  let calls = [];
  let mf;
  const outbound = async (request) => {
    const url = new URL(request.url);
    calls.push(url);
    assert.equal(url.origin, "https://api.open-meteo.com");
    assert.ok(["/v1/forecast", "/v1/gfs"].includes(url.pathname));
    assert.equal(
      url.searchParams.get("models"),
      url.pathname === "/v1/forecast"
        ? "ecmwf_ifs025,icon_global,gfs_global"
        : "gfs_global",
    );
    assert.equal(
      url.searchParams.get("hourly"),
      url.pathname === "/v1/forecast"
        ? "temperature_2m,apparent_temperature,relative_humidity_2m,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation"
        : "precipitation_probability",
    );
    assert.equal(
      url.searchParams.get("current"),
      url.pathname === "/v1/gfs"
        ? "temperature_2m,apparent_temperature,relative_humidity_2m,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation"
        : null,
    );
    assert.equal(url.searchParams.get("wind_speed_unit"), "ms");
    assert.equal(url.searchParams.get("timezone"), "Europe/Moscow");
    assert.equal(
      (Date.parse(url.searchParams.get("end_hour")) -
        Date.parse(url.searchParams.get("start_hour"))) /
        3600000,
      168,
    );
    return new Response(url.pathname === "/v1/gfs" ? auxiliary : forecast);
  };
  try {
    mf = make(dir, outbound);
    let object = await stub(mf);
    let r = await object.fetch(req());
    assert.equal(r.status, 200);
    assert.equal((await r.json()).results.length, 2);
    assert.equal(calls.length, 2);
    r = await object.fetch(req());
    assert.equal(r.status, 429);
    assert.equal(calls.length, 2);
    await mf.dispose();
    mf = make(dir, outbound);
    object = await stub(mf);
    r = await object.fetch(req());
    assert.equal(r.status, 429);
    assert.equal(calls.length, 2);
  } finally {
    await mf?.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test("concurrent workerd requests cannot overspend; internal inputs cannot select URL or cost", async () => {
  const dir = await mkdtemp(join(tmpdir(), "quota-race-"));
  let calls = 0;
  let mf;
  try {
    mf = make(dir, async (request) => {
      calls++;
      await new Promise((r) => setTimeout(r, 40));
      const url = new URL(request.url);
      return new Response(url.pathname === "/v1/gfs" ? auxiliary : forecast);
    });
    const object = await stub(mf);
    for (const body of [
      {
        locationId: "moscow",
        geographyVersion: geography,
        url: "https://evil.invalid",
      },
      { locationId: "unknown", geographyVersion: geography },
      { locationId: "moscow", geographyVersion: "old" },
      { locationId: "moscow", geographyVersion: geography, cost: 0 },
    ])
      assert.equal((await object.fetch(req(body))).status, 400);
    assert.equal(calls, 0);
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => object.fetch(req())),
    );
    assert.equal(responses.filter((r) => r.status === 200).length, 1);
    assert.equal(calls, 2);
  } finally {
    await mf?.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test("timeout leaves real SQLite pending across runtime restart, with no automatic retry", async () => {
  const dir = await mkdtemp(join(tmpdir(), "quota-timeout-"));
  let calls = 0;
  let mf;
  try {
    mf = make(dir, async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 8500));
      return new Response(forecast);
    });
    const object = await stub(mf);
    const response = await object.fetch(req());
    const batch = await response.json();
    assert.equal(response.status, 200);
    assert.equal(batch.results[0].code, "timeout");
    assert.equal(batch.results[0].uncertain, true);
    assert.equal(calls, 2);
    await mf.dispose();
    mf = make(dir, async () => {
      calls++;
      return new Response(forecast);
    });
    const restarted = await stub(mf);
    assert.equal((await restarted.fetch(req())).status, 429);
    assert.equal(calls, 2);
  } finally {
    await mf?.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test("completed upstream 429 is returned with Retry-After, not retried or refunded", async () => {
  const dir = await mkdtemp(join(tmpdir(), "quota-429-"));
  let calls = 0;
  let mf;
  try {
    mf = make(dir, async () => {
      calls++;
      return new Response("", {
        status: 429,
        headers: { "Retry-After": "120" },
      });
    });
    const object = await stub(mf);
    const batch = await (await object.fetch(req())).json();
    assert.equal(batch.results[0].code, "rate_limited");
    assert.equal(batch.results[0].retryAfter, 120);
    assert.equal(batch.results[0].uncertain, false);
    assert.equal((await object.fetch(req())).status, 429);
    assert.equal(calls, 2);
  } finally {
    await mf?.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
