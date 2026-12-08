// @vitest-environment jsdom
import React from "react";
import { it, expect, vi, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@testing-library/jest-dom/vitest";
import { App } from "../src/App";
import {
  normalizeModels,
  normalizeAux,
  LOCATIONS,
  type Bundle,
} from "../src/weather";
import forecast from "./fixtures/moscow-forecast.json";
import aux from "./fixtures/moscow-gfs.json";
const fetchedAt = "2026-12-02T15:00:00Z";
const data: Bundle = {
  version: 1,
  location: LOCATIONS[0],
  fetchedAt,
  status: "fresh",
  ageSeconds: 0,
  hourlyModels: normalizeModels(forecast, fetchedAt),
  ...normalizeAux(aux, fetchedAt),
  errors: [],
};
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <App now={new Date(fetchedAt)} />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});
it("shows truthful location, current, provenance and keyboard-native time/metric controls without refetching", async () => {
  const fetcher = vi.fn(async () => Response.json(data));
  vi.stubGlobal("fetch", fetcher);
  mount();
  expect(
    await screen.findByText("Текущая модельная оценка"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Проверочная точка города доступна отдельно/),
  ).toBeInTheDocument();
  expect(screen.getAllByText(/900/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/GEFS/).length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText("Показатель"), {
    target: { value: "wind_speed_10m" },
  });
  fireEvent.change(screen.getByLabelText("Час прогноза"), {
    target: { value: "2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "7 дней" }));
  expect(
    screen.getByRole("table", { name: "Суточное сравнение" }),
  ).toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText("Тема"), {
    target: { value: "dark" },
  });
  expect(document.documentElement.dataset.theme).toBe("dark");
});
it("shows partial/null without turning it into zero, and renders no synthetic current", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        ...data,
        status: "partial",
        current: null,
        probability: null,
      }),
    ),
  );
  mount();
  expect(
    await screen.findByText(/Часть данных недоступна/),
  ).toBeInTheDocument();
  expect(screen.getByText("Текущая оценка недоступна")).toBeInTheDocument();
});
it("shows 429 and disables immediate manual retries", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response("{}", { status: 429, headers: { "Retry-After": "60" } }),
    ),
  );
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent(/429/);
  expect(screen.getByRole("button", { name: "Обновить" })).toBeDisabled();
});
it("changes city only after debounce and preserves selection locally", async () => {
  const fetcher = vi.fn(async (input: string) =>
    Response.json({
      ...data,
      location: input.includes("spb") ? LOCATIONS[1] : LOCATIONS[0],
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  mount();
  await screen.findByText("Текущая модельная оценка");
  fireEvent.change(screen.getByLabelText("Город"), {
    target: { value: "spb" },
  });
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(localStorage.getItem("meteoradar.location")).toBe("spb");
});
it("marks client-held data stale from fetched time even when transport said fresh", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ ...data, fetchedAt: "2026-12-02T14:00:00Z" }),
  );
  mount();
  await screen.findByText("Текущая модельная оценка");
  const status = screen.getByText(/^Устаревший прогноз · возраст \d+ мин$/);
  expect(status).toHaveAttribute("role", "status");
  expect(status).toHaveTextContent(/Устаревший прогноз · возраст \d+ мин/);
});
it("keeps hourly probability visible when all deterministic models are unavailable", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ ...data, status: "partial", hourlyModels: null }),
  );
  mount();
  await screen.findByText("Текущая модельная оценка");
  expect(
    screen.getByRole("table", { name: "Почасовое сравнение" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Вероятность GEFS · предыдущий час"),
  ).toBeInTheDocument();
});

it("labels calm wind and actual model participants accessibly", async () => {
  const bundle = structuredClone(data);
  bundle.hourlyModels!.models = bundle.hourlyModels!.models.slice(0, 2);
  bundle.hourlyModels!.models.forEach((m, i) =>
    m.hours.forEach((h) => {
      h.values.wind_speed_10m = 0.05;
      h.values.wind_direction_10m = (i + 1) * 100;
    }),
  );
  vi.stubGlobal("fetch", async () => Response.json(bundle));
  mount();
  await screen.findByText("Текущая модельная оценка");
  fireEvent.change(screen.getByLabelText("Показатель"), {
    target: { value: "wind_direction_10m" },
  });
  expect(
    screen.getAllByText(/Штиль: направление не определено/).length,
  ).toBeGreaterThan(0);
  expect(
    screen.getByRole("img", { name: /сравнение моделей/ }),
  ).toHaveAccessibleName(/моделей: 2/);
});
it("selects all real districts and preserves city selection without fetching all districts", async () => {
  const fetcher = vi.fn(async (url: string) => {
    const id = new URL(url, "http://localhost").searchParams.get("locationId");
    return Response.json({
      ...data,
      location: LOCATIONS.find((l) => l.id === id) ?? LOCATIONS[0],
    });
  });
  vi.stubGlobal("fetch", fetcher);
  mount();
  await screen.findByText("Текущая модельная оценка");
  const district = (
    await import("../src/districts.json")
  ).default.locations.find(
    (d) => d.name === "Центральный административный округ",
  )!;
  fireEvent.change(screen.getByLabelText("Округ"), {
    target: { value: district.id },
  });
  await waitFor(() =>
    expect(screen.getByLabelText("Округ")).toHaveValue(district.id),
  );
  await waitFor(() =>
    expect(
      fetcher.mock.calls.filter(([url]) => String(url).startsWith("/api/")),
    ).toHaveLength(2),
  );
  expect(screen.getByLabelText("Город")).toHaveValue("moscow");
  expect(
    screen.getByText("Административные округа Москвы"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Границы справочные, по данным OpenStreetMap/),
  ).toBeInTheDocument();
});
it("separates reference provenance from district provenance with a complete unfiltered catalog", async () => {
  const fetcher = vi.fn(async (url: string) =>
    Response.json({
      ...data,
      location:
        LOCATIONS.find(
          (l) =>
            l.id ===
            new URL(url, "http://localhost").searchParams.get("locationId"),
        ) ?? LOCATIONS[0],
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  mount();
  await screen.findByText("Текущая модельная оценка");
  expect(
    screen.queryByText(/районного каталога пока нет/),
  ).not.toBeInTheDocument();
  expect(screen.getByText(/Проверочная точка города: 55/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Округ"), {
    target: { value: "osm-2162196" },
  });
  await waitFor(() =>
    expect(
      screen.getByText(/Внутренняя расчётная точка территории:/),
    ).toBeInTheDocument(),
  );
  expect(screen.getByLabelText("Округ")).toHaveValue("osm-2162196");
});
it("announces partial and cooldown in separate polite status regions, not alerts", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(
        {
          ...data,
          status: "partial",
          errors: [
            { product: "auxiliary", code: "rate_limited", retryAfter: 120 },
          ],
        },
        { headers: { "Retry-After": "120" } },
      ),
    ),
  );
  mount();
  const notice = await screen.findByText(/auxiliary: rate_limited/);
  expect(notice).toHaveAttribute("role", "status");
  expect(notice).toHaveAttribute("aria-live", "polite");
  const cooldown = screen.getByText(/Обновление доступно не ранее/);
  expect(cooldown).toHaveAttribute("role", "status");
  expect(cooldown).toHaveAttribute("aria-live", "polite");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each(["unknown", "", "{broken", "spb"])(
  "canonicalizes stored %j before the first request",
  async (stored) => {
    localStorage.setItem("meteoradar.location", stored);
    const id = stored === "spb" ? "spb" : "moscow";
    const observed: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      observed.push(url);
      expect(localStorage.getItem("meteoradar.location")).toBe(id);
      return Response.json({
        ...data,
        location: LOCATIONS.find((l) => l.id === id),
      });
    });
    const view = mount();
    await screen.findByText("Текущая модельная оценка");
    expect(observed).toEqual(["/api/v1/forecast?locationId=" + id]);
    view.unmount();
    mount();
    await screen.findByText("Текущая модельная оценка");
    expect(localStorage.getItem("meteoradar.location")).toBe(id);
    expect(observed).toEqual(
      Array(2).fill("/api/v1/forecast?locationId=" + id),
    );
  },
);
it("remains usable when persisted settings cannot be read or written", async () => {
  vi.stubGlobal("localStorage", {
    getItem() {
      throw Error("blocked");
    },
    setItem() {
      throw Error("blocked");
    },
  });
  const observed: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    observed.push(url);
    return Response.json(data);
  });
  mount();
  await screen.findByText("Текущая модельная оценка");
  expect(observed).toEqual(["/api/v1/forecast?locationId=moscow"]);
});
it("uses only mmHg across pressure surfaces and a complete Okrug select without search or participant counters", async () => {
  const d = structuredClone(data);
  d.current!.values.pressure_msl = 1000;
  d.hourlyModels!.models.forEach((m) =>
    m.hours.forEach((h) => (h.values.pressure_msl = 1013.25)),
  );
  vi.stubGlobal("fetch", async () => Response.json(d));
  mount();
  await screen.findByText("Текущая модельная оценка");
  expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  expect(
    screen.getByRole("combobox", { name: "Округ" }).querySelectorAll("option"),
  ).toHaveLength(13);
  expect(screen.getByText("750,1")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Показатель"), {
    target: { value: "pressure_msl" },
  });
  expect(
    screen.queryByRole("columnheader", { name: "N" }),
  ).not.toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/N=|гПа|hPa/);
  expect(screen.getAllByText(/мм рт. ст./).length).toBeGreaterThan(2);
  expect(screen.getAllByText(/760/).length).toBeGreaterThan(1);
});
