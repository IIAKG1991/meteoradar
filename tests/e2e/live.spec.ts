import { test, expect } from "@playwright/test";
import type { Bundle } from "../../src/weather";
import { FIELDS, nearestHours } from "../../src/weather";

test("bounded real Worker smoke: both reference points, current, GEFS and at least two hourly families", async ({
  request,
  page,
}, info) => {
  test.skip(
    process.env.METEORADAR_LIVE !== "1",
    "Opt-in only: four upstream HTTP requests on two cold bundles.",
  );
  const evidence = [];
  for (const id of ["moscow", "spb"]) {
    const response = await request.get("/api/v1/forecast?locationId=" + id);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-security-policy"]).toContain(
      "default-src 'self'",
    );
    const b = (await response.json()) as Bundle;
    expect(b.location.id).toBe(id);
    expect(b.status).toBe("fresh");
    const models = b.hourlyModels?.models ?? [],
      times = nearestHours(models, new Date());
    expect(times).toHaveLength(24);
    expect(
      models.filter((m) =>
        times.every((t) => {
          const h = m.hours.find((h) => h.time === t);
          return (
            h?.values.temperature_2m !== null &&
            h?.values.wind_speed_10m !== null
          );
        }),
      ).length,
    ).toBeGreaterThanOrEqual(2);
    for (const m of models) {
      expect(m.hours).toHaveLength(169);
      for (const field of FIELDS)
        expect(m.hours.some((h) => h.values[field] !== null)).toBe(true);
    }
    expect(b.current?.intervalSeconds).toBe(900);
    expect(b.probability?.hours).toHaveLength(169);
    expect(b.hourlyModels?.issuedAt).toBeNull();
    evidence.push({
      id,
      status: response.status(),
      fetchedAt: b.fetchedAt,
      currentValidAt: b.current?.time,
      models: models.map((m) => ({ id: m.id, hours: m.hours.length })),
      probability: b.probability?.source,
    });
  }
  await info.attach("live-evidence.json", {
    body: JSON.stringify(evidence, null, 2),
    contentType: "application/json",
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Текущая модельная оценка" }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("live-worker.png"),
    fullPage: false,
  });
});
