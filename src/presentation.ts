import { METRICS, type Metric } from "./weather";
export const number = (value: number | null) =>
  value === null
    ? "—"
    : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(
        value,
      );
export const convert = (value: number | null, metric: Metric) =>
  value === null
    ? null
    : metric === "pressure_msl"
      ? (value * 100) / 133.322387415
      : value;
export const unit = (metric: Metric) =>
  metric === "pressure_msl"
    ? "мм рт. ст."
    : METRICS[metric].unit === "m/s"
      ? "м/с"
      : METRICS[metric].unit === "mm"
        ? "мм"
        : METRICS[metric].unit;
export const formatValue = (value: number | null, metric: Metric) =>
  number(convert(value, metric));
