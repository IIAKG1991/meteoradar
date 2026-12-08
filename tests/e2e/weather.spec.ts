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
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /^Устаревший прогноз · возраст \d+ мин$/ }),
  ).toHaveText(/Устаревший прогноз · возраст \d+ мин/);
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
  const map = page.getByRole("group", {
    name: "Карта территорий",
    exact: true,
  });
  await expect(map).toBeVisible();
  await expect(map.locator("path.district")).toHaveCount(12);
  await map.screenshot({ path: info.outputPath("moscow-12-overview.png") });
  await page
    .getByRole("combobox", {
      name: "Округ",
      exact: true,
    })
    .selectOption("osm-2162196");
  await expect.poll(() => requests).toBe(2);
  await expect(map.locator(".selected")).toHaveCount(1);
  await expect(map.locator("path.district")).toHaveCount(12);
  const transform = await map
    .locator(".map-viewport")
    .getAttribute("transform");
  await map.focus();
  await page.keyboard.press("ArrowRight");
  await expect(map.locator(".map-viewport")).not.toHaveAttribute(
    "transform",
    transform!,
  );
  await page
    .getByRole("button", { name: "Приблизить карту", exact: true })
    .click();
  await expect(map.locator(".map-viewport")).toHaveAttribute(
    "transform",
    /scale\(1.5\)/,
  );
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
      .getByRole("group", { name: "Карта территорий", exact: true })
      .locator("path.district"),
  ).toHaveCount(18);
  await page
    .getByRole("combobox", {
      name: "Округ",
      exact: true,
    })
    .selectOption("osm-1114193");
  await expect.poll(() => requests).toBeGreaterThanOrEqual(3);
  await expect(page.locator(".map-reading")).toContainText(
    "Адмиралтейский район",
  );
  await expect(page.locator(".map-reading")).not.toContainText("ожидаем");
  expect(requests).toBeLessThanOrEqual(4);
  await expect(
    page.getByText("Административные районы Санкт-Петербурга", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Час прогноза", { exact: true })).toHaveValue(
    "0",
  );
  await map.screenshot({ path: info.outputPath("spb-18-overview.png") });
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});

test("point layers visualize selected-hour wind temperature and rain at 360px without extra requests", async ({
  page,
}, info) => {
  let requests = 0;
  const times = bundle
    .hourlyModels!.models[0].hours.filter(
      (h) => Date.parse(h.time) > Date.parse(fetchedAt),
    )
    .map((h) => h.time);
  const hourlyModels = {
    ...bundle.hourlyModels!,
    models: bundle.hourlyModels!.models.map((m) => ({
      ...m,
      hours: m.hours.map((h) => ({
        ...h,
        values: {
          ...h.values,
          wind_speed_10m: 3,
          wind_direction_10m: h.time === times[0] ? 0 : 90,
          temperature_2m: h.time === times[0] ? -5 : 30,
          precipitation: h.time === times[0] ? 0 : 7,
        },
      })),
    })),
  };
  await page.route("**/api/v1/forecast?*", async (route) => {
    requests++;
    const id = new URL(route.request().url()).searchParams.get("locationId");
    await route.fulfill({
      json: {
        ...bundle,
        hourlyModels,
        location: LOCATIONS.find((l) => l.id === id),
      },
    });
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  const map = page.getByRole("region", { name: "Территории и точка прогноза" }),
    glyph = map.locator(".weather-point");
  await expect(glyph).toBeVisible();
  await expect(glyph.locator(".marker-value")).toHaveText("-5 °C");
  const cold = await glyph.locator("circle").getAttribute("fill");
  const layer = page.getByRole("combobox", { name: "Слой карты", exact: true });
  await layer.selectOption("wind_speed_10m");
  await expect(glyph.locator(".wind-arrow")).toHaveAttribute(
    "transform",
    "rotate(180)",
  );
  await page.getByLabel("Час прогноза", { exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(glyph.locator(".wind-arrow")).toHaveAttribute(
    "transform",
    "rotate(270)",
  );
  await expect(map.locator(".map-reading")).toContainText("м/с");
  await page
    .getByRole("button", { name: "К выбранной точке", exact: true })
    .click();
  await expect(map.locator(".map-viewport")).toHaveAttribute(
    "transform",
    /scale\(3\)/,
  );
  await map.screenshot({ path: info.outputPath("wind-360.png") });
  await layer.selectOption("temperature_2m");
  await expect(glyph.locator("circle")).not.toHaveAttribute("fill", cold!);
  await expect(glyph.locator(".marker-value")).toHaveText("30 °C");
  await layer.selectOption("precipitation");
  await expect(glyph.locator(".marker-value")).toHaveText("7 мм");
  await expect(map.locator(".map-legend")).toContainText("не вероятность GEFS");
  const wet = await glyph.locator("circle").getAttribute("fill");
  await page.getByLabel("Час прогноза", { exact: true }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(glyph.locator("circle")).not.toHaveAttribute("fill", wet!);
  await expect(glyph.locator(".marker-value")).toHaveText("0 мм");
  expect(requests).toBe(1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page
    .getByRole("combobox", { name: "Тема", exact: true })
    .selectOption("dark");
  await layer.selectOption("precipitation");
  await map.screenshot({ path: info.outputPath("rain-dark-360.png") });
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  expect(requests).toBe(1);
});

test("AA control borders and polite delivery transitions", async ({ page }) => {
  await page.clock.install({ time: new Date(fetchedAt) });
  let requests = 0;
  await page.route("**/api/v1/forecast?*", async (route) => {
    requests++;
    await route.fulfill({
      json:
        requests !== 2
          ? bundle
          : {
              ...bundle,
              status: "partial",
              errors: [
                { product: "auxiliary", code: "rate_limited", retryAfter: 120 },
              ],
            },
      headers: requests !== 2 ? {} : { "Retry-After": "120" },
    });
  });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Обновить", exact: true }),
  ).toBeEnabled();
  for (const theme of ["light", "dark"]) {
    await page
      .getByRole("combobox", { name: "Тема", exact: true })
      .selectOption(theme);
    const ratios = await page
      .locator("select, .controls input")
      .evaluateAll((elements) => {
        const luminance = (color: string) => {
          const rgb = color
            .match(/[\d.]+/g)!
            .slice(0, 3)
            .map(Number)
            .map((v) => {
              v /= 255;
              return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
            });
          return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
        };
        return elements.flatMap((el) => {
          const s = getComputedStyle(el);
          const border = luminance(s.borderTopColor);
          return [
            s.backgroundColor,
            getComputedStyle(document.documentElement).backgroundColor,
          ].map((c) => {
            const bg = luminance(c);
            return (
              (Math.max(border, bg) + 0.05) / (Math.min(border, bg) + 0.05)
            );
          });
        });
      });
    expect(ratios.length).toBeGreaterThan(0);
    expect(Math.min(...ratios)).toBeGreaterThanOrEqual(3);
    console.log(
      `Control border minimum ${theme}: ${Math.min(...ratios).toFixed(2)}:1`,
    );
  }
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  const cooldown = page
    .getByRole("status")
    .filter({ hasText: "Обновление доступно не ранее" });
  const partial = page
    .getByRole("status")
    .filter({ hasText: "auxiliary: rate_limited" });
  await expect(cooldown).toBeVisible();
  await expect(partial).toBeVisible();
  await expect(cooldown).toHaveAttribute("aria-live", "polite");
  await expect(partial).toHaveAttribute("aria-live", "polite");
  await expect(page.getByRole("alert")).toHaveCount(0);
  const before = await cooldown.textContent();
  await page.clock.fastForward(61000);
  expect(await cooldown.textContent()).toBe(before);
  expect(requests).toBe(2);
  await page.clock.fastForward(61000);
  await expect(cooldown).toHaveCount(0);
  expect(requests).toBe(2);
  await expect(
    page.getByRole("button", { name: "Обновить", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await expect(partial).toHaveCount(0);
  expect(requests).toBe(3);
});

test("initial location debounce must not reset a keyboard-selected forecast hour", async ({
  page,
}) => {
  await page.clock.install({ time: new Date(fetchedAt) });
  await page.clock.pauseAt(new Date(fetchedAt));
  await page.route("**/api/v1/forecast?*", (route) =>
    route.fulfill({ json: bundle }),
  );
  const response = page.waitForResponse("**/api/v1/forecast?*");
  await page.goto("/");
  await (await response).finished();
  await page.clock.runFor(1);
  const slider = page.getByLabel("Час прогноза", { exact: true });
  await expect(slider).toHaveAttribute("max", "23");
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveValue("1");
  await page.clock.fastForward(301);
  await expect(slider).toHaveValue("1");
});

test("migrates persisted Moscow district before request without copying old-version IndexedDB forecasts", async ({
  page,
}) => {
  let offline = true;
  const ids: string[] = [];
  await page.addInitScript(async (oldBundle) => {
    if (localStorage.getItem("geo-migration-fixture")) return;
    localStorage.setItem("geo-migration-fixture", "1");
    localStorage.setItem("meteoradar.location", "osm-226927");
    await new Promise<void>((resolve, reject) => {
      const r = indexedDB.open("meteoradar", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("forecast");
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        const db = r.result;
        const tx = db.transaction("forecast", "readwrite");
        for (const id of ["osm-226927", "osm-226149"])
          tx.objectStore("forecast").put(
            {
              ...oldBundle,
              location: { id, geographyVersion: "osm-8b5af655cdbc8f99" },
            },
            "osm-8b5af655cdbc8f99:" + id,
          );
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
  }, bundle);
  await page.route("**/api/v1/forecast?*", async (route) => {
    const id = new URL(route.request().url()).searchParams.get("locationId")!;
    ids.push(id);
    if (offline) await route.abort();
    else
      await route.fulfill({
        json: { ...bundle, location: LOCATIONS.find((l) => l.id === id) },
      });
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toBeVisible();
  expect(ids).toEqual(["osm-226149"]);
  await expect(
    page.getByRole("combobox", {
      name: "Округ",
      exact: true,
    }),
  ).toHaveValue("osm-226149");
  await expect(
    page.getByRole("heading", { name: "Текущая модельная оценка" }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem("meteoradar.location")),
  ).toBe("osm-226149");
  offline = false;
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Текущая модельная оценка" }),
  ).toBeVisible();
  offline = true;
  await page.reload();
  await expect(
    page.getByRole("status").filter({ hasText: /Устаревший прогноз/ }),
  ).toBeVisible();
  expect(ids).toEqual(["osm-226149", "osm-226149", "osm-226149"]);
  const keys = await page.evaluate(
    () =>
      new Promise<IDBValidKey[]>((resolve, reject) => {
        const r = indexedDB.open("meteoradar", 1);
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const db = r.result,
            tx = db.transaction("forecast", "readonly"),
            q = tx.objectStore("forecast").getAllKeys();
          tx.oncomplete = () => {
            db.close();
            resolve(q.result);
          };
        };
      }),
  );
  expect(
    keys.filter((k) => String(k).startsWith("osm-8b5af655cdbc8f99:")),
  ).toHaveLength(2);
  expect(
    keys.filter((k) => !String(k).startsWith("osm-8b5af655cdbc8f99:")),
  ).toEqual([
    LOCATIONS.find((l) => l.id === "osm-226149")!.geographyVersion +
      ":osm-226149",
  ]);
});
test("pressure is mmHg on every surface; scalar gaps survive API and IDB without freshening age", async ({
  page,
}) => {
  const d = structuredClone(bundle);
  d.current!.values.pressure_msl = 1000;
  d.hourlyModels!.models.forEach((m) =>
    m.hours.forEach((h) => (h.values.pressure_msl = 1013.25)),
  );
  d.hourlyModels!.models[0].hours[18].values.precipitation = -0.03;
  let offline = false,
    requests = 0;
  await page.route("**/api/v1/forecast?*", async (route) => {
    requests++;
    if (offline) await route.abort();
    else await route.fulfill({ json: d });
  });
  await page.goto("/");
  await expect(
    page.getByText("Часть данных недоступна · пропуски показаны как —", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Давление", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".current-grid")).toContainText("750,1");
  await page
    .getByRole("combobox", { name: "Показатель", exact: true })
    .selectOption("pressure_msl");
  await expect(page.locator(".map-reading")).toContainText("760 мм рт. ст.");
  await expect(page.locator(".weather-point title")).toContainText(
    "760 мм рт. ст.",
  );
  await expect(page.getByLabel("Легенда слоя карты")).toContainText(
    "мм рт. ст.",
  );
  await expect(
    page.getByRole("table", { name: "Почасовое сравнение" }),
  ).toContainText("760");
  expect(await page.locator(".chart svg text").allTextContents()).toEqual(
    expect.arrayContaining(["760", "759,2", "760,7"]),
  );
  await page.getByRole("button", { name: "7 дней", exact: true }).click();
  await expect(
    page.getByRole("table", { name: "Суточное сравнение" }),
  ).toContainText("мм рт. ст.");
  await expect(
    page.getByRole("table", { name: "Суточное сравнение" }),
  ).toContainText("760");
  await expect(page.locator("body")).not.toContainText("N=");
  await expect(page.locator("body")).not.toContainText("гПа");
  expect(requests).toBe(1);
  // Corrupt a persisted scalar in a prior fresh envelope; keep provenance and cooldown.
  await page.evaluate(
    async () =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open("meteoradar", 1);
        req.onsuccess = () => {
          const db = req.result,
            tx = db.transaction("forecast", "readwrite"),
            store = tx.objectStore("forecast");
          const all = store.openCursor();
          all.onsuccess = () => {
            const cursor = all.result;
            if (cursor) {
              const entry = cursor.value;
              entry.bundle.status = "fresh";
              entry.bundle.current.values.pressure_msl = "bad";
              entry.delivery.retryNotBefore = Date.now() + 120000;
              cursor.update(entry);
            }
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  offline = true;
  await page.reload();
  await expect(
    page.getByText(/^Устаревший прогноз · возраст 0 мин$/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Обновить", exact: true }),
  ).toBeDisabled();
  await expect(page.locator(".current-grid")).toContainText("—");
  await expect(page.locator(".provenance")).toContainText("02.12");
  expect(requests).toBe(1);
});
