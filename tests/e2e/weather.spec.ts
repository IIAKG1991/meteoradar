import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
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
  await page.clock.setFixedTime(new Date(fetchedAt));
});
for (const width of [360, 768, 1440])
  for (const theme of ["light", "dark"]) {
    test(`${width}px ${theme}: readable, accessible, local interactions`, async ({
      page,
    }, info) => {
      let requests = 0;
      await page.route("**/api/v1/forecast?*", async (route) => {
        requests++;
        await route.fulfill({ json: bundle });
      });
      await page.setViewportSize({ width, height: 960 });
      await page.goto("/");
      await page
        .getByRole("combobox", { name: "Тема", exact: true })
        .selectOption(theme);
      await expect(
        page.getByRole("heading", { name: "Текущая модельная оценка" }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page
        .getByRole("combobox", { name: "Показатель", exact: true })
        .selectOption("wind_speed_10m");
      await page.getByLabel("Час прогноза", { exact: true }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(
        page.getByLabel("Час прогноза", { exact: true }),
      ).toHaveValue("1");
      await page.screenshot({
        path: info.outputPath(`weather-${width}-${theme}.png`),
        fullPage: true,
      });
      const accessibility = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(accessibility.violations).toEqual([]);
      await page.getByRole("button", { name: "7 дней", exact: true }).click();
      await page
        .getByRole("combobox", { name: "Показатель", exact: true })
        .selectOption("precipitation");
      await expect(
        page
          .getByRole("table", { name: "Суточное сравнение" })
          .locator("tbody tr"),
      ).toHaveCount(7);
      await expect(
        page.getByText("Вероятность за сутки не вычисляется.", {
          exact: false,
        }),
      ).toBeVisible();
      expect(requests).toBe(1);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    });
  }
test("system theme, keyboard navigation, persisted city and offline IndexedDB fallback", async ({
  page,
}) => {
  let offline = false,
    requests = 0;
  await page.route("**/api/v1/forecast?*", async (route) => {
    requests++;
    if (offline) await route.abort();
    else {
      const id = new URL(route.request().url()).searchParams.get("locationId");
      await route.fulfill({
        json: { ...bundle, location: LOCATIONS.find((l) => l.id === id) },
      });
    }
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Текущая модельная оценка" }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Город", exact: true })
    .selectOption("spb");
  await expect.poll(() => requests).toBe(2);
  await expect(page.getByRole("button", { name: "Обновить" })).toBeEnabled();
  offline = true;
  await page.reload();
  await expect(page.getByRole("status")).toContainText("Устаревший прогноз");
  await expect(
    page.getByRole("combobox", { name: "Город", exact: true }),
  ).toHaveValue("spb");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "К прогнозу" })).toBeFocused();
});
test("all unavailable and 429 never produce demo values or auto retry", async ({
  page,
}) => {
  let requests = 0;
  await page.route("**/api/v1/forecast?*", async (route) => {
    requests++;
    await route.fulfill({
      status: 429,
      headers: { "Retry-After": "60" },
      json: { error: "quota" },
    });
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("429");
  await expect(page.getByRole("button", { name: "Обновить" })).toBeDisabled();
  await expect(
    page.getByRole("heading", { name: "Текущая модельная оценка" }),
  ).toHaveCount(0);
  expect(requests).toBe(1);
});
