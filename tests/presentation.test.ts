import { it, expect } from "vitest";
import { formatValue, unit, convert } from "../src/presentation";
it("formats canonical hPa only as mmHg without changing protocol data", () => {
  expect(formatValue(1000, "pressure_msl")).toBe("750,1");
  expect(formatValue(1013.25, "pressure_msl")).toBe("760");
  expect(formatValue(null, "pressure_msl")).toBe("—");
  expect(unit("pressure_msl")).toBe("мм рт. ст.");
  expect(convert(-12, "temperature_2m")).toBe(-12);
});
