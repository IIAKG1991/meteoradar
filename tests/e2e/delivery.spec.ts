import { test, expect } from "@playwright/test";
import { normalizeModels, normalizeAux, LOCATIONS } from "../../src/weather";
import forecast from "../fixtures/moscow-forecast.json" with { type: "json" };
import aux from "../fixtures/moscow-gfs.json" with { type: "json" };
const fetchedAt = "2026-12-02T15:00:00.000Z";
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
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date(fetchedAt) });
});
for (const status of ["partial", "stale"])
  test(`200 ${status}: cooldown survives reload, expiry never fetches`, async ({
    page,
  }) => {
    let requests = 0;
    await page.route("**/api/v1/forecast?*", async (route) => {
      requests++;
      await route.fulfill({
        json: { ...bundle, status },
        headers: { "Retry-After": "60" },
      });
    });
    await page.goto("/");
    const refresh = page.getByRole("button", { name: "Обновить", exact: true });
    await expect(
      page.getByText(/Автоматического запроса не будет/),
    ).toBeVisible();
    await expect(refresh).toBeDisabled();
    await page.reload();
    await expect(refresh).toBeDisabled();
    expect(requests).toBe(1);
    await page.clock.fastForward(61000);
    await expect(refresh).toBeEnabled();
    expect(requests).toBe(1);
    await refresh.click();
    await expect.poll(() => requests).toBe(2);
  });
for (const withCache of [false, true])
  test(`429 cache=${withCache}: persistent deadline and unchanged fetchedAt`, async ({
    page,
  }) => {
    let requests = 0;
    const deadline = Date.parse(fetchedAt) + 120000;
    await page.route("**/api/v1/forecast?*", async (route) => {
      requests++;
      if (withCache && requests === 1) await route.fulfill({ json: bundle });
      else
        await route.fulfill({
          status: 429,
          json: {},
          headers: { "Retry-After": new Date(deadline).toUTCString() },
        });
    });
    await page.goto("/");
    const refresh = page.getByRole("button", { name: "Обновить", exact: true });
    if (withCache) {
      await expect(
        page.getByRole("heading", { name: "Текущая модельная оценка" }),
      ).toBeVisible();
      await page.clock.fastForward(10000);
      await refresh.click();
    }
    await expect(
      page.getByText(/Автоматического запроса не будет/),
    ).toBeVisible();
    await expect(refresh).toBeDisabled();
    const expectedRequests = withCache ? 2 : 1;
    const entry = await page.evaluate(async () => {
      return await new Promise<{
        delivery: { retryNotBefore: number };
        bundle: { fetchedAt: string } | null;
      }>((resolve, reject) => {
        const open = indexedDB.open("meteoradar", 1);
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction("forecast", "readonly"),
            req = tx.objectStore("forecast").getAll();
          tx.oncomplete = () => {
            resolve(req.result[0]);
            db.close();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    });
    expect(entry.delivery.retryNotBefore).toBe(deadline);
    if (withCache) expect(entry.bundle?.fetchedAt).toBe(fetchedAt);
    else expect(entry.bundle).toBeNull();
    await page.reload();
    await expect(refresh).toBeDisabled();
    expect(requests).toBe(expectedRequests);
    await page.clock.fastForward(121000);
    await expect(refresh).toBeEnabled();
    expect(requests).toBe(expectedRequests);
  });
