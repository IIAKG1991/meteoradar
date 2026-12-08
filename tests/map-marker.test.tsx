// @vitest-environment jsdom
import React from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, it, expect } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  WeatherPoint,
  MapLegend,
  mapUnit,
  districtCount,
} from "../src/MapWeather";
afterEach(cleanup);
const props = {
  metric: "wind_speed_10m" as const,
  value: 3,
  direction: {
    median: 0,
    min: null,
    max: null,
    n: 3,
    vectorN: 3,
    windState: "defined" as const,
  },
  pending: false,
};
it("draws wind towards south for northerly wind, changes with the selected hour", () => {
  const { container, rerender } = render(
    <svg>
      <WeatherPoint {...props} />
    </svg>,
  );
  expect(container.querySelector(".wind-arrow")).toHaveAttribute(
    "transform",
    "rotate(180)",
  );
  rerender(
    <svg>
      <WeatherPoint {...props} direction={{ ...props.direction, median: 90 }} />
    </svg>,
  );
  expect(container.querySelector(".wind-arrow")).toHaveAttribute(
    "transform",
    "rotate(270)",
  );
  expect(container.textContent).toContain("откуда: 90°");
});
it("never draws a guessed arrow for calm, cancelled, missing or pending wind", () => {
  const { container, rerender } = render(
    <svg>
      <WeatherPoint
        {...props}
        direction={{ ...props.direction, median: null, windState: "calm" }}
      />
    </svg>,
  );
  expect(container.textContent).toContain("Штиль");
  expect(container.querySelector(".wind-arrow")).toBeNull();
  for (const state of ["cancelled", "missing"] as const) {
    rerender(
      <svg>
        <WeatherPoint
          {...props}
          direction={{ ...props.direction, median: null, windState: state }}
        />
      </svg>,
    );
    expect(container.querySelector(".wind-arrow")).toBeNull();
  }
  rerender(
    <svg>
      <WeatherPoint {...props} pending />
    </svg>,
  );
  expect(container.querySelector(".wind-arrow")).toBeNull();
});
it("renders real temperature/precipitation colors, amounts and separate no-data glyphs, never probability", () => {
  const { container, rerender } = render(
    <svg>
      <WeatherPoint {...props} metric="temperature_2m" value={-5} />
    </svg>,
  );
  const cold = container.querySelector("circle")!.getAttribute("fill");
  rerender(
    <svg>
      <WeatherPoint {...props} metric="temperature_2m" value={30} />
    </svg>,
  );
  expect(container.querySelector("circle")!.getAttribute("fill")).not.toBe(
    cold,
  );
  rerender(
    <svg>
      <WeatherPoint {...props} metric="precipitation" value={0} />
    </svg>,
  );
  const dry = container.querySelector("circle")!.getAttribute("fill");
  expect(container.textContent).toContain("0 мм");
  rerender(
    <svg>
      <WeatherPoint {...props} metric="precipitation" value={7} />
    </svg>,
  );
  expect(container.querySelector("circle")!.getAttribute("fill")).not.toBe(dry);
  expect(container.textContent).toContain("7 мм");
  expect(container.textContent).not.toContain("%");
  rerender(
    <svg>
      <WeatherPoint {...props} metric="precipitation" value={null} />
    </svg>,
  );
  expect(container.textContent).toContain("Нет данных");
});
it("provides temperature and precipitation scales, wind convention and Russian units", () => {
  const { rerender } = render(<MapLegend metric="temperature_2m" />);
  expect(screen.getByText(/ниже 0/)).toBeInTheDocument();
  rerender(<MapLegend metric="precipitation" />);
  expect(screen.getByText(/не вероятность/)).toBeInTheDocument();
  rerender(<MapLegend metric="wind_speed_10m" />);
  expect(screen.getByText(/куда/)).toBeInTheDocument();
  expect(mapUnit("wind_speed_10m")).toBe("м/с");
  expect(mapUnit("precipitation")).toBe("мм");
  expect(mapUnit("pressure_msl")).toBe("мм рт. ст.");
  expect([1, 2, 5, 11, 21, 22].map(districtCount)).toEqual([
    "территория",
    "территории",
    "территорий",
    "территорий",
    "территория",
    "территории",
  ]);
});
