import { METRICS, type Metric, type Summary } from "./weather";
export const TEMPERATURE_SCALE = [
  { label: "ниже 0 °C", color: "#79b8ed" },
  { label: "от 0 до <15 °C", color: "#8cceac" },
  { label: "от 15 до <25 °C", color: "#f5c46b" },
  { label: "от 25 °C", color: "#ee8980" },
];
export const RAIN_SCALE = [
  { label: "0 мм", color: "#ffffff" },
  { label: ">0 до <1 мм", color: "#a8d7f0" },
  { label: "от 1 до <5 мм", color: "#4c9bd3" },
  { label: "от 5 мм", color: "#245487" },
];
export function mapUnit(metric: Metric) {
  const u = METRICS[metric].unit;
  return u === "m/s" ? "м/с" : u === "mm" ? "мм" : u === "hPa" ? "гПа" : u;
}
export function districtCount(n: number) {
  const m = n % 100;
  return m >= 11 && m <= 14
    ? "территорий"
    : n % 10 === 1
      ? "территория"
      : n % 10 >= 2 && n % 10 <= 4
        ? "территории"
        : "территорий";
}
export function WeatherPoint({
  metric,
  value,
  direction,
  pending,
}: {
  metric: Metric;
  value: number | null;
  direction: Summary | null;
  pending: boolean;
}) {
  const wind = metric === "wind_speed_10m" || metric === "wind_direction_10m";
  const temperature =
    metric === "temperature_2m" || metric === "apparent_temperature";
  const state = direction?.windState;
  const calm = wind && !pending && state === "calm";
  const cancelled = wind && !pending && state === "cancelled";
  const available = !pending && value !== null;
  const arrow =
    wind &&
    available &&
    state === "defined" &&
    direction?.median !== null &&
    direction?.median !== undefined;
  const amount = available
    ? value.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) +
      " " +
      mapUnit(metric)
    : "—";
  const description = pending
    ? "Ожидаем выбранную точку"
    : calm
      ? "Штиль: направление не определено"
      : cancelled
        ? "Компенсация: направление не определено"
        : !available
          ? "Нет данных"
          : wind && !arrow
            ? "Направление недоступно"
            : METRICS[metric].label;
  const fill = !available
    ? "#e0e0e0"
    : temperature
      ? TEMPERATURE_SCALE[value < 0 ? 0 : value < 15 ? 1 : value < 25 ? 2 : 3]
          .color
      : metric === "precipitation"
        ? RAIN_SCALE[value === 0 ? 0 : value < 1 ? 1 : value < 5 ? 2 : 3].color
        : "#ffffff";
  return (
    <g className="weather-point" pointerEvents="none">
      <title>
        {description} · {amount}
        {arrow
          ? ` · откуда: ${direction.median}°; стрелка показывает куда`
          : ""}
      </title>
      <circle r="17" fill={fill} stroke="#172a2c" strokeWidth="2" />
      {arrow ? (
        <path
          className="wind-arrow"
          d="M0 12V-12 M-7 -4L0 -12L7 -4"
          transform={`rotate(${(direction.median! + 180) % 360})`}
          fill="none"
          stroke="#172a2c"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <text
          className="marker-symbol"
          textAnchor="middle"
          y="6"
          fill="#172a2c"
        >
          {calm
            ? "○"
            : cancelled
              ? "↔"
              : !available
                ? "?"
                : metric === "precipitation"
                  ? "●"
                  : "·"}
        </text>
      )}
      <text className="marker-value" textAnchor="middle" y="35">
        {calm ? "Штиль" : amount}
      </text>
    </g>
  );
}
export function MapLegend({ metric }: { metric: Metric }) {
  const temperature =
      metric === "temperature_2m" || metric === "apparent_temperature",
    rain = metric === "precipitation",
    wind = metric === "wind_speed_10m" || metric === "wind_direction_10m";
  return (
    <div className="map-legend" aria-label="Легенда слоя карты">
      <p>
        {temperature
          ? "Температура выбранной точки, °C"
          : rain
            ? "Осадки за предыдущий час: количество в мм, не вероятность GEFS (%)"
            : wind
              ? "Ветер: стрелка показывает куда дует; числовое направление — откуда, по часовой стрелке от севера. Север на карте сверху."
              : "Значение только выбранной точки, " + mapUnit(metric)}
      </p>
      {(temperature || rain) && (
        <ul>
          {(temperature ? TEMPERATURE_SCALE : RAIN_SCALE).map((s) => (
            <li key={s.label}>
              <svg width="20" height="20" aria-hidden="true">
                <circle
                  cx="10"
                  cy="10"
                  r="8"
                  fill={s.color}
                  stroke="currentColor"
                />
              </svg>
              {s.label}
            </li>
          ))}
        </ul>
      )}
      <p className="muted">
        {wind
          ? "○ — штиль; ↔ — компенсация направлений; без стрелки — направление недоступно. "
          : ""}
        ? / — — нет данных или выбранная точка ещё загружается. Цвета условные,
        не шкала опасности.
      </p>
    </div>
  );
}
