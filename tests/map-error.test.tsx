// @vitest-environment jsdom
import React from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { DistrictMap } from "../src/DistrictMap";

vi.mock("../public/geography/districts.json", () => {
  throw new Error("Geography chunk unavailable");
});
afterEach(cleanup);

it("offers the existing territory list, not removed search, when the map cannot load", async () => {
  render(
    <DistrictMap
      cityId="moscow"
      locationId="moscow"
      onSelect={() => {}}
      metric="temperature_2m"
      onMetric={() => {}}
      time={undefined}
      value={null}
      pending={false}
      direction={null}
    />,
  );
  expect(
    await screen.findByText(
      "Карта недоступна. Список территорий работает без карты.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Поиск/)).not.toBeInTheDocument();
});
