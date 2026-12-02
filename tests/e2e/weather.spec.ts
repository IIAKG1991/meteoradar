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

test("real OSM districts: keyboard map, local layers/time and one selected-point request", async ({
  page,
}, info) => {
  let requests = 0;
  await page.route("**/api/v1/forecast?*", async (route) => {
    requests++;
    const id = new URL(route.request().url()).searchParams.get("locationId");
    await route.fulfill({
      json: { ...bundle, location: LOCATIONS.find((l) => l.id === id) },
    });
  });
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/");
  const map = page.getByRole("group", { name: "Карта районов", exact: true });
  await expect(map).toBeVisible();
  await expect(map.locator("path.district")).toHaveCount(132);
  await page.getByLabel("Поиск района", { exact: true }).fill("Кунцево");
  await page
    .getByRole("combobox", { name: "Район или проверочная точка", exact: true })
    .selectOption("osm-226927");
  await expect.poll(() => requests).toBe(2);
  await expect(map.locator(".selected")).toHaveCount(1);
  const transform = await map.locator("g").getAttribute("transform");
  await map.focus();
  await page.keyboard.press("ArrowRight");
  await expect(map.locator("g")).not.toHaveAttribute("transform", transform!);
  await page
    .getByRole("button", { name: "Приблизить карту", exact: true })
    .click();
  await expect(map.locator("g")).toHaveAttribute("transform", /scale\(1.5\)/);
  for (const metric of ["temperature_2m", "wind_speed_10m", "precipitation"])
    await page
      .getByRole("combobox", { name: "Слой карты", exact: true })
      .selectOption(metric);
  await page.getByLabel("Час прогноза", { exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  expect(requests).toBe(2);
  await map.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("district-map.png") });
  await page
    .getByRole("combobox", { name: "Город", exact: true })
    .selectOption("spb");
  await expect(
    page
      .getByRole("group", { name: "Карта районов", exact: true })
      .locator("path.district"),
  ).toHaveCount(18);
  await page
    .getByRole("combobox", { name: "Район или проверочная точка", exact: true })
    .selectOption("osm-1114193");
  await expect.poll(() => requests).toBeGreaterThanOrEqual(3);
  await expect(page.locator(".map-reading")).toContainText(
    "Адмиралтейский район",
  );
  await expect(page.locator(".map-reading")).not.toContainText("ожидаем");
  expect(requests).toBeLessThanOrEqual(4);
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});
