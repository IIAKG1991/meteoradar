import { useEffect, useMemo, useRef, useState } from "react";
import type { FeatureCollection, Polygon, MultiPolygon } from "geojson";
import { LOCATIONS, METRICS, type Metric, type Summary } from "./weather";
import { WeatherPoint, MapLegend, mapUnit } from "./MapWeather";
type Geography = FeatureCollection<
  Polygon | MultiPolygon,
  { id: string; name: string; cityId: string }
>;
export function DistrictMap({
  cityId,
  locationId,
  onSelect,
  metric,
  onMetric,
  time,
  value,
  n,
  pending,
  direction,
}: {
  cityId: string;
  locationId: string;
  onSelect: (id: string) => void;
  metric: Metric;
  onMetric: (m: Metric) => void;
  time: string | undefined;
  value: number | null;
  n: number;
  pending: boolean;
  direction: Summary | null;
}) {
  const [geo, setGeo] = useState<Geography | null>(null),
    [failed, setFailed] = useState(false);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  useEffect(() => {
    let active = true;
    import("../public/geography/districts.json")
      .then((d) => {
        if (active) setGeo(d.default as unknown as Geography);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);
  const shapes = useMemo(() => {
    const features =
      geo?.features.filter((f) => f.properties.cityId === cityId) ?? [];
    const cos = Math.cos(((cityId === "spb" ? 60 : 56) * Math.PI) / 180);
    const all = features.flatMap((f) =>
      f.geometry.type === "Polygon"
        ? f.geometry.coordinates.flat()
        : f.geometry.coordinates.flat(2),
    );
    if (!all.length) return null;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const [lon, lat] of all) {
      minX = Math.min(minX, lon * cos);
      maxX = Math.max(maxX, lon * cos);
      minY = Math.min(minY, -lat);
      maxY = Math.max(maxY, -lat);
    }
    const scale = Math.min(700 / (maxX - minX), 300 / (maxY - minY));
    const project = (lon: number, lat: number) => [
      380 + (lon * cos - (minX + maxX) / 2) * scale,
      180 + (-lat - (minY + maxY) / 2) * scale,
    ];
    const paths = features.map((f) => ({
      id: f.properties.id,
      name: f.properties.name,
      d: (f.geometry.type === "Polygon"
        ? [f.geometry.coordinates]
        : f.geometry.coordinates
      )
        .map((p) =>
          p
            .map(
              (r) =>
                r
                  .map(([x, y], i) => {
                    const a = project(x, y);
                    return (i ? "L" : "M") + a.join(",");
                  })
                  .join(" ") + "Z",
            )
            .join(" "),
        )
        .join(" "),
    }));
    return { paths, project };
  }, [geo, cityId]);
  const point = LOCATIONS.find((l) => l.id === locationId);
  const marker =
    point && shapes ? shapes.project(point.longitude, point.latitude) : null;
  const move = (x: number, y: number) =>
    setView((v) => ({
      ...v,
      x: Math.max(-3040, Math.min(3040, v.x + x)),
      y: Math.max(-1440, Math.min(1440, v.y + y)),
    }));
  const zoom = (factor: number) =>
    setView((v) => ({ ...v, zoom: Math.max(1, Math.min(8, v.zoom * factor)) }));
  return (
    <section className="district-map" aria-labelledby="map-title">
      <h2 id="map-title">Территории и точка прогноза</h2>
      <div className="controls">
        <label>
          Слой карты
          <select
            value={metric}
            onChange={(e) => onMetric(e.target.value as Metric)}
          >
            {Object.entries(METRICS).map(([id, m]) => (
              <option key={id} value={id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <div className="map-buttons" aria-label="Управление картой">
          <button onClick={() => zoom(1.5)} aria-label="Приблизить карту">
            +
          </button>
          <button onClick={() => zoom(1 / 1.5)} aria-label="Отдалить карту">
            −
          </button>
          <button
            disabled={!marker}
            onClick={() => {
              if (marker)
                setView({
                  zoom: 3,
                  x: (380 - marker[0]) * 3,
                  y: (180 - marker[1]) * 3,
                });
            }}
          >
            К выбранной точке
          </button>
          <button onClick={() => setView({ zoom: 1, x: 0, y: 0 })}>
            Весь город
          </button>
          <button
            onClick={() => move(40, 0)}
            aria-label="Сдвинуть карту вправо"
          >
            →
          </button>
          <button
            onClick={() => move(-40, 0)}
            aria-label="Сдвинуть карту влево"
          >
            ←
          </button>
          <button
            onClick={() => move(0, -40)}
            aria-label="Сдвинуть карту вверх"
          >
            ↑
          </button>
          <button onClick={() => move(0, 40)} aria-label="Сдвинуть карту вниз">
            ↓
          </button>
        </div>
      </div>
      <p className="muted" id="map-help">
        Выберите территорию на карте или в списке выше. Перетаскивание и кнопки
        — сдвиг; стрелки при фокусе карты — сдвиг, +/− — масштаб. Время меняется
        общим ползунком прогноза ниже.
      </p>
      {failed ? (
        <p>Карта недоступна. Поиск и список территорий работают без карты.</p>
      ) : !shapes ? (
        <p>Загружаем границы…</p>
      ) : (
        <div
          tabIndex={0}
          role="group"
          aria-label="Карта территорий"
          aria-describedby="map-help"
          onKeyDown={(e) => {
            const shifts: Record<string, [number, number]> = {
              ArrowLeft: [-40, 0],
              ArrowRight: [40, 0],
              ArrowUp: [0, -40],
              ArrowDown: [0, 40],
            };
            if (shifts[e.key]) {
              e.preventDefault();
              move(...shifts[e.key]);
            }
            if (e.key === "+" || e.key === "-") {
              e.preventDefault();
              zoom(e.key === "+" ? 1.5 : 1 / 1.5);
            }
          }}
        >
          <svg
            viewBox="0 0 760 360"
            role="img"
            aria-label="Границы OSM и выбранная точка; погода только для одной точки"
            onPointerDown={(e) => {
              drag.current = { x: e.clientX, y: e.clientY, moved: false };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d && e.buttons) {
                const rect = e.currentTarget.getBoundingClientRect();
                const dx = ((e.clientX - d.x) * 760) / rect.width,
                  dy = ((e.clientY - d.y) * 360) / rect.height;
                if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
                if (d.moved) move(dx, dy);
                d.x = e.clientX;
                d.y = e.clientY;
              }
            }}
            onPointerLeave={() => {
              drag.current = null;
            }}
            onPointerUp={() => {
              setTimeout(() => {
                drag.current = null;
              }, 0);
            }}
          >
            <g
              className="map-viewport"
              transform={`translate(${380 + view.x} ${180 + view.y}) scale(${view.zoom}) translate(-380 -180)`}
            >
              {shapes.paths.map((p) => (
                <path
                  key={p.id}
                  d={p.d}
                  fillRule="evenodd"
                  className={
                    p.id === locationId ? "district selected" : "district"
                  }
                  vectorEffect="non-scaling-stroke"
                  onClick={() => {
                    if (!drag.current?.moved) onSelect(p.id);
                  }}
                >
                  <title>{p.name}</title>
                </path>
              ))}
              {marker && (
                <g
                  transform={`translate(${marker[0]} ${marker[1]}) scale(${1 / view.zoom})`}
                >
                  <WeatherPoint
                    metric={metric}
                    value={value}
                    direction={direction}
                    pending={pending}
                  />
                </g>
              )}
            </g>
          </svg>
        </div>
      )}
      <MapLegend metric={metric} />
      <p aria-live="polite" className="map-reading">
        {point?.name} ·{" "}
        {time
          ? new Date(time).toLocaleString("ru-RU", {
              timeZone: "Europe/Moscow",
            })
          : "нет срока"}{" "}
        МСК · {METRICS[metric].label}:{" "}
        {pending
          ? "ожидаем выбранную точку"
          : value === null
            ? "нет данных"
            : value.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) +
              " " +
              mapUnit(metric)}{" "}
        · N={pending ? 0 : n}
        {!pending &&
          (metric === "wind_speed_10m" || metric === "wind_direction_10m") && (
            <span>
              {" "}
              ·{" "}
              {direction?.windState === "calm"
                ? "Штиль: направление не определено"
                : direction?.windState === "cancelled"
                  ? "Компенсация: направление не определено"
                  : direction?.median != null
                    ? "Направление откуда: " +
                      direction.median.toLocaleString("ru-RU", {
                        maximumFractionDigits: 1,
                      }) +
                      "°; стрелка показывает куда"
                    : "Направление недоступно"}
            </span>
          )}
      </p>
      <p className="muted">
        Нейтральные границы — не погодная заливка. Значение относится только к
        маркеру, не ко всей площади территории. Модельная сетка не следует
        административным границам; размер территории не означает локальную
        точность прогноза.
      </p>
      <small>
        ©{" "}
        <a href="https://www.openstreetmap.org/copyright">
          OpenStreetMap contributors · ODbL
        </a>{" "}
        · <a href="/geography/manifest.json">Источники и версия географии</a>
      </small>
    </section>
  );
}
