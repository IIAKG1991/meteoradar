import { useEffect, useState } from "react";
import { resolveLocation } from "./location";
import { DistrictMap } from "./DistrictMap";
import { districtCount } from "./MapWeather";
import { useQuery } from "@tanstack/react-query";
import { ApiError, fetchForecast, setting, saveSetting } from "./client";
import {
  LOCATIONS,
  CITIES,
  DISTRICTS,
  GEOGRAPHY_VERSION,
  METRICS,
  FIELDS,
  FAMILIES,
  calendarDays,
  nearestHours,
  hourlySummary,
  dailySummary,
  dailyModel,
  pressure,
  type Metric,
  type Model,
  type Summary,
  type Bundle,
} from "./weather";

const dateTime = (time: string) =>
  new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(time));
const number = (n: number | null) =>
  n === null
    ? "—"
    : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(n);
const unit = (metric: Metric, mm: boolean) =>
  metric === "pressure_msl"
    ? mm
      ? "мм рт. ст."
      : "гПа"
    : METRICS[metric].unit === "m/s"
      ? "м/с"
      : METRICS[metric].unit === "mm"
        ? "мм"
        : METRICS[metric].unit;
const convert = (v: number | null, metric: Metric, mm: boolean) =>
  metric === "pressure_msl" ? pressure(v, mm ? "mmHg" : "hPa") : v;
function Spread({
  value,
  metric,
  mm,
}: {
  value: Summary;
  metric: Metric;
  mm: boolean;
}) {
  return (
    <span className="spread">
      N={value.n}
      {value.vectorN !== undefined
        ? ` · векторов: ${value.vectorN}`
        : ""} ·{" "}
      {value.windState === "calm"
        ? "Штиль: направление не определено"
        : value.windState === "cancelled"
          ? "Компенсация: направление не определено"
          : value.n === 0
            ? "нет данных"
            : value.n === 1
              ? "сравнение недоступно"
              : metric === "wind_direction_10m"
                ? value.median === null
                  ? "направление неопределённо"
                  : "круговое среднее"
                : `${number(convert(value.min, metric, mm))}…${number(convert(value.max, metric, mm))} ${unit(metric, mm)}`}
    </span>
  );
}
function Chart({
  models,
  times,
  metric,
  selected,
  onSelect,
  mm,
}: {
  models: Model[];
  times: string[];
  metric: Metric;
  selected: number;
  onSelect: (i: number) => void;
  mm: boolean;
}) {
  const raw = models
    .flatMap((m) =>
      times.map(
        (t) => m.hours.find((h) => h.time === t)?.values[metric] ?? null,
      ),
    )
    .filter((v): v is number => v !== null);
  const lo = Math.min(0, ...raw),
    hi = Math.max(1, ...raw),
    x = (i: number) => 40 + (i * 660) / Math.max(1, times.length - 1),
    y = (v: number) => 155 - ((v - lo) / (hi - lo)) * 120;
  return (
    <div className="chart">
      <svg
        viewBox="0 0 740 200"
        role="img"
        aria-label={`${METRICS[metric].label}: сравнение моделей: ${models.length}. Значения доступны в таблице ниже.`}
      >
        {[0, 1, 2].map((i) => (
          <g key={i}>
            <line
              x1="40"
              x2="700"
              y1={35 + i * 60}
              y2={35 + i * 60}
              className="gridline"
            />
            <text x="3" y={39 + i * 60}>
              {number(convert(hi - ((hi - lo) * i) / 2, metric, mm))}
            </text>
          </g>
        ))}
        {models.map((m, mi) => {
          let path = "";
          let open = false;
          return (
            <g className={"model-" + mi} key={m.id}>
              {times.map((t, i) => {
                const h = m.hours.find((h) => h.time === t),
                  v = h?.values[metric] ?? null;
                if (v === null) {
                  open = false;
                  return null;
                }
                if (metric === "wind_direction_10m")
                  return <circle key={t} cx={x(i)} cy={y(v)} r="3" />;
                path += `${open ? "L" : "M"}${x(i)},${y(v)} `;
                open = true;
                return metric === "wind_speed_10m" &&
                  h?.values.wind_direction_10m !== null ? (
                  <text
                    key={t}
                    x={x(i)}
                    y={y(v) - 7}
                    textAnchor="middle"
                    transform={`rotate(${(h?.values.wind_direction_10m ?? 0) + 180},${x(i)},${y(v) - 7})`}
                  >
                    ↑
                  </text>
                ) : null;
              })}
              <path d={path} fill="none" strokeWidth="2.5" />
            </g>
          );
        })}
        <line
          x1={x(selected)}
          x2={x(selected)}
          y1="20"
          y2="165"
          className="cursor"
        />
        {times
          .filter((_, i) => i % 6 === 0)
          .map((t) => (
            <text key={t} x={x(times.indexOf(t))} y="190" textAnchor="middle">
              {dateTime(t)}
            </text>
          ))}
      </svg>
      <label className="slider-label">
        Час прогноза
        <input
          type="range"
          min="0"
          max={Math.max(0, times.length - 1)}
          value={selected}
          onChange={(e) => onSelect(Number(e.target.value))}
        />
      </label>
      <div className="legend">
        {FAMILIES.map((m, i) => (
          <span className={"model-" + i} key={m.id}>
            <i /> {m.name}
          </span>
        ))}
      </div>
    </div>
  );
}
function Provenance({ data }: { data: Bundle }) {
  return (
    <details className="provenance">
      <summary>Источники, время и ограничения</summary>
      <p>
        Поставщик{" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo
        </a>{" "}
        · данные CC BY 4.0. Центры ECMWF, DWD, NOAA. Только некоммерческое
        использование бесплатного API; доступность не гарантируется.
      </p>
      <p>
        Выпуск моделей неизвестен (issuedAt = null). Время получения — не время
        выпуска. Все часы на экране: Europe/Moscow (UTC+3).
      </p>
      <dl>
        {[
          ["Часовые модели", data.hourlyModels],
          ["Текущая оценка GFS", data.current],
          ["Вероятность GEFS", data.probability],
        ].map(([label, p]) => {
          const product = p as
            Bundle["current"] | Bundle["hourlyModels"] | Bundle["probability"];
          return (
            <div key={String(label)}>
              <dt>{String(label)}</dt>
              <dd>
                {product
                  ? `Получено ${dateTime(product.fetchedAt)} МСК. Координаты ответа ${product.grid.latitude}, ${product.grid.longitude}.`
                  : "Недоступно"}
              </dd>
            </div>
          );
        })}
      </dl>
      <p>
        Координаты ответа — метаданные пакета, не подтверждение отдельного узла
        каждой модели.{" "}
        {data.location.id.startsWith("osm-")
          ? "Внутренняя расчётная точка территории"
          : "Проверочная точка города"}
        : {data.location.latitude}, {data.location.longitude}. География OSM
        справочная; не для юридического определения границ.
      </p>
      <ul>
        {FAMILIES.map((m) => (
          <li key={m.id}>
            {m.name}: {m.resolution}. Почасовая сетка провайдера может быть
            интерполирована; не означает нативного разрешения 1 час.
          </li>
        ))}
      </ul>
      <p>
        Сводка: медиана / min–max / N отдельно для каждого скаляра, один голос
        на семейство. Семейства не считаются статистически независимыми. Разброс
        — не доверительный интервал. N=1: сравнение недоступно. Направление:
        равновесное круговое среднее, без линейных min–max; штиль &lt;0,2 м/с и
        компенсация (R&lt;0,1) не дают уверенного направления. N направления —
        число семейств с парой скорость/направление, включая штиль; число
        векторов исключает штиль. Для суток N учитывает только полные 24 пары;
        векторы — семейства с определённым суточным направлением и средней
        скоростью не ниже 0,2 м/с.
      </p>
      <p>
        GEFS: вероятность более 0,1 мм за предыдущий час; не голосование
        моделей, не суточная вероятность. Ощущаемая температура — производная
        Open-Meteo с учётом ветра, влажности и радиации; методика может
        отличаться от других сервисов.
      </p>
      <p>
        Часовые осадки и порывы относятся к предыдущему часу. Интенсивность =
        сумма за час / 1 час. Для current интервал{" "}
        {data.current?.intervalSeconds ?? "неизвестен"} с: сумма осадков не
        выдаётся за часовую, интенсивность current не рассчитывается без
        подтверждения семантики накопления.
      </p>
      <p>
        Сутки рассчитываются сначала внутри каждой модели: среднее мгновенных
        величин [00:00,24:00), сумма осадков и максимум порывов (00:00,24:00].
        Для полного агрегата нужны 24 значения. Направление — круговое. Затем
        сводка моделей; неполные сутки исключены из сводки, не дополнены нулями.
      </p>
      <p>
        Настройки хранятся локально; последний прогноз — в IndexedDB не более 6
        часов для отображения. Сервер обращается к Open-Meteo. Нет аналитики,
        аккаунтов или геолокации. Кеш 30 минут локален для узла Cloudflare; не
        глобальный ограничитель квоты. Защита публичной квоты и техническая
        проверка справочной географии — условия выпуска.
      </p>
    </details>
  );
}
export function App({ now = new Date() }: { now?: Date }) {
  const [location, setLocation] = useState(() => {
    const { id } = resolveLocation(setting("location", "moscow"));
    saveSetting("location", id);
    return id;
  });
  const [search, setSearch] = useState("");
  const cityId = LOCATIONS.find((l) => l.id === location)!.cityId;
  const cityDistricts = DISTRICTS.filter((l) => l.cityId === cityId);
  const matches = cityDistricts.filter((l) =>
    l.name
      .toLocaleLowerCase("ru")
      .includes(search.trim().toLocaleLowerCase("ru")),
  );
  const districtOptions = cityDistricts.filter(
    (l) => l.id === location || matches.includes(l),
  );
  const [active, setActive] = useState(location),
    [theme, setTheme] = useState(() => setting("theme", "system")),
    [metric, setMetric] = useState<Metric>("temperature_2m"),
    [period, setPeriod] = useState<"hourly" | "daily">("hourly"),
    [selected, setSelected] = useState(0),
    [mm, setMm] = useState(false),
    [clock, setClock] = useState(Date.now());
  useEffect(() => {
    if (location === active) {
      saveSetting("location", location);
      return;
    }
    const timer = setTimeout(() => {
      setActive(location);
      setSelected(0);
      saveSetting("location", location);
    }, 300);
    return () => clearTimeout(timer);
  }, [location, active]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    saveSetting("theme", theme);
  }, [theme]);
  const query = useQuery({
    queryKey: ["forecast", GEOGRAPHY_VERSION, active],
    queryFn: () => fetchForecast(active),
    staleTime: 1800000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
  });
  const error = query.error instanceof ApiError ? query.error : null;
  const retryNotBefore = Math.max(
    error?.retryAt ?? 0,
    query.data?.delivery.retryNotBefore ?? 0,
  );
  useEffect(() => {
    if (retryNotBefore <= Date.now()) return;
    const timer = setTimeout(
      () => setClock(Date.now()),
      Math.min(2147483647, Math.max(0, retryNotBefore - Date.now()) + 100),
    );
    return () => clearTimeout(timer);
  }, [retryNotBefore, clock]);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const data = query.data,
    models = data?.hourlyModels?.models ?? [],
    times = [
      ...new Set([
        ...nearestHours(models, now),
        ...(data?.probability?.hours.map((h) => h.time) ?? []),
      ]),
    ]
      .filter((t) => Date.parse(t) > now.getTime())
      .sort()
      .slice(0, 24),
    index = Math.min(selected, Math.max(0, times.length - 1)),
    time = times[index],
    values = time ? hourlySummary(models, time) : null;
  const days = calendarDays(now),
    current = data?.current;
  const ageSeconds = data
    ? Math.max(
        0,
        data.ageSeconds,
        (now.getTime() - Date.parse(data.fetchedAt)) / 1000,
      )
    : 0;
  const isStale = data?.status === "stale" || ageSeconds >= 1800;
  return (
    <>
      <a className="skip" href="#forecast">
        К прогнозу
      </a>
      <div className="shell">
        <header>
          <a className="brand" href="/" aria-label="Метеорадар, главная">
            <span aria-hidden="true">◉</span> метеорадар
          </a>
          <label className="theme">
            Тема
            <select value={theme} onChange={(e) => setTheme(e.target.value)}>
              <option value="system">Системная</option>
              <option value="light">Светлая</option>
              <option value="dark">Тёмная</option>
            </select>
          </label>
        </header>
        <main id="forecast">
          <section className="intro">
            <p className="eyebrow">НЕБО В ЦИФРАХ / ПРОВЕРОЧНЫЙ СРЕЗ</p>
            <div className="title-row">
              <h1>Погода без догадок.</h1>
              <label>
                Город
                <select
                  value={cityId}
                  onChange={(e) => {
                    setLocation(e.target.value);
                    setSearch("");
                  }}
                >
                  {CITIES.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="muted">
              Границы справочные, по данным OpenStreetMap; не предназначены для
              юридического определения границ. Не наблюдение и не радар осадков.
              Проверочная точка города доступна отдельно от административных
              территорий и не является административной единицей.
            </p>
            <p>
              {cityId === "moscow"
                ? "Административные округа Москвы"
                : "Административные районы Санкт-Петербурга"}
            </p>
            <div className="controls">
              <label>
                Поиск территории
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <label>
                Территория или проверочная точка
                <select
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                >
                  <option value={cityId}>Проверочная точка города</option>
                  {districtOptions.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="muted">
              Найдено {matches.length} из {cityDistricts.length} ·{" "}
              {matches.length} {districtCount(matches.length)} по запросу.
              Выбранная точка сохраняется, даже если не совпадает с поиском.
            </p>
          </section>
          <DistrictMap
            key={cityId}
            cityId={cityId}
            locationId={location}
            onSelect={setLocation}
            metric={metric}
            onMetric={setMetric}
            time={time}
            value={values?.[metric].median ?? null}
            n={values?.[metric].n ?? 0}
            direction={values?.wind_direction_10m ?? null}
            pending={
              !time || location !== active || data?.location.id !== location
            }
          />
          <div className="status-row">
            <p role="status">
              {query.isFetching
                ? "Получаем прогноз…"
                : data && isStale
                  ? `Устаревший прогноз · возраст ${Math.floor(ageSeconds / 60)} мин`
                  : data?.status === "partial"
                    ? "Часть данных недоступна · пропуски показаны как —"
                    : data
                      ? "Прогноз получен · модельные данные"
                      : "Прогноз не загружен"}
            </p>
            <button
              disabled={
                query.isFetching ||
                location !== active ||
                retryNotBefore > Math.max(clock, Date.now())
              }
              onClick={() => void query.refetch()}
            >
              Обновить
            </button>
          </div>
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="notice"
          >
            {retryNotBefore > Math.max(clock, Date.now()) ? (
              <>
                Обновление доступно не ранее{" "}
                {dateTime(new Date(retryNotBefore).toISOString())} МСК.
                Автоматического запроса не будет.
              </>
            ) : null}
          </p>
          {query.error && (
            <p role="alert" className="notice">
              {query.error.message}
            </p>
          )}
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="notice"
          >
            {data?.errors.length
              ? data.errors
                  .map(
                    (e) =>
                      `${e.product}: ${e.code}${e.retryAfter ? ` · повтор не ранее ${e.retryAfter} с` : ""}`,
                  )
                  .join("; ")
              : null}
          </p>
          {data && (
            <>
              <section className="current" aria-labelledby="current-title">
                <div>
                  <p className="eyebrow">СЕЙЧАС / {data.location.name} · GFS</p>
                  <h2 id="current-title">Текущая модельная оценка</h2>
                  {current ? (
                    <>
                      <div className="hero-value">
                        {number(current.values.temperature_2m)}
                        <span>°C</span>
                      </div>
                      <p>
                        Ощущается {number(current.values.apparent_temperature)}{" "}
                        °C
                      </p>
                      <p className="muted">
                        Действует {dateTime(current.time)} МСК · интервал{" "}
                        {current.intervalSeconds} с
                      </p>
                    </>
                  ) : (
                    <p>Текущая оценка недоступна</p>
                  )}
                </div>
                <dl className="current-grid">
                  {FIELDS.filter(
                    (k) =>
                      k !== "temperature_2m" && k !== "apparent_temperature",
                  ).map((k) => (
                    <div key={k}>
                      <dt>
                        {k === "precipitation"
                          ? "Осадки current · не часовая сумма"
                          : METRICS[k].label}
                      </dt>
                      <dd>
                        {number(convert(current?.values[k] ?? null, k, mm))}{" "}
                        <small>{unit(k, mm)}</small>
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
              <section
                className="forecast-section"
                aria-labelledby="comparison-title"
              >
                <div className="section-head">
                  <div>
                    <p className="eyebrow">ТРИ СЕМЕЙСТВА / ОДНА КАРТИНА</p>
                    <h2 id="comparison-title">Прогноз и расхождения</h2>
                  </div>
                  <div className="segmented" aria-label="Горизонт">
                    <button
                      aria-pressed={period === "hourly"}
                      onClick={() => setPeriod("hourly")}
                    >
                      24 часа
                    </button>
                    <button
                      aria-pressed={period === "daily"}
                      onClick={() => setPeriod("daily")}
                    >
                      7 дней
                    </button>
                  </div>
                </div>
                <div className="controls">
                  <label>
                    Показатель
                    <select
                      value={metric}
                      onChange={(e) => setMetric(e.target.value as Metric)}
                    >
                      {FIELDS.map((k) => (
                        <option value={k} key={k}>
                          {METRICS[k].label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Давление
                    <select
                      value={mm ? "mmHg" : "hPa"}
                      onChange={(e) => setMm(e.target.value === "mmHg")}
                    >
                      <option value="hPa">гПа</option>
                      <option value="mmHg">мм рт. ст.</option>
                    </select>
                  </label>
                </div>
                {period === "hourly" ? (
                  <>
                    {time && values ? (
                      <>
                        <div className="selected-reading">
                          <div>
                            <p>
                              {dateTime(time)} МСК · {METRICS[metric].label}
                            </p>
                            <strong>
                              {number(
                                convert(values[metric].median, metric, mm),
                              )}{" "}
                              <small>
                                {values[metric].median === null
                                  ? ""
                                  : unit(metric, mm)}
                              </small>
                            </strong>
                            <Spread
                              value={values[metric]}
                              metric={metric}
                              mm={mm}
                            />
                          </div>
                          <div>
                            <p>Вероятность GEFS · предыдущий час</p>
                            <strong>
                              {number(
                                data.probability?.hours.find(
                                  (h) => h.time === time,
                                )?.value ?? null,
                              )}{" "}
                              <small>%</small>
                            </strong>
                            {metric === "precipitation" && (
                              <p>
                                Средняя интенсивность:{" "}
                                {number(values.precipitation.median)} мм/ч
                              </p>
                            )}
                          </div>
                        </div>
                        <Chart
                          models={models}
                          times={times}
                          metric={metric}
                          selected={index}
                          onSelect={setSelected}
                          mm={mm}
                        />
                        <p className="muted">
                          Медиана и межмодельный разброс, не доверительный
                          интервал. Часовые отметки — конец интервала осадков,
                          момент мгновенных величин. {times.length}/24 будущих
                          часов.
                        </p>
                        <div
                          className="table-scroll"
                          tabIndex={0}
                          role="region"
                          aria-label="Почасовая таблица с горизонтальной прокруткой"
                        >
                          <table aria-label="Почасовое сравнение">
                            <caption>
                              {METRICS[metric].label}, {unit(metric, mm)} ·
                              время МСК
                            </caption>
                            <thead>
                              <tr>
                                <th>Время</th>
                                <th>Сводка</th>
                                <th>N</th>
                                {FAMILIES.map((m) => (
                                  <th key={m.id}>{m.name}</th>
                                ))}
                                <th>GEFS, % за час</th>
                              </tr>
                            </thead>
                            <tbody>
                              {times.map((t) => {
                                const s = hourlySummary(models, t)[metric];
                                return (
                                  <tr key={t} aria-selected={t === time}>
                                    <th>
                                      <button
                                        onClick={() =>
                                          setSelected(times.indexOf(t))
                                        }
                                      >
                                        {dateTime(t)}
                                      </button>
                                    </th>
                                    <td>
                                      {number(convert(s.median, metric, mm))}
                                      <Spread
                                        value={s}
                                        metric={metric}
                                        mm={mm}
                                      />
                                    </td>
                                    <td>{s.n}</td>
                                    {FAMILIES.map((m) => (
                                      <td key={m.id}>
                                        {number(
                                          convert(
                                            models
                                              .find((v) => v.id === m.id)
                                              ?.hours.find((h) => h.time === t)
                                              ?.values[metric] ?? null,
                                            metric,
                                            mm,
                                          ),
                                        )}
                                      </td>
                                    ))}
                                    <td>
                                      {number(
                                        data.probability?.hours.find(
                                          (h) => h.time === t,
                                        )?.value ?? null,
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </>
                    ) : (
                      <p className="notice">
                        Почасовые модели недоступны или их горизонт истёк.
                        Прогноз не продлевается.
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <p className="muted">
                      Сегодня и следующие 6 календарных дней, МСК. Средние
                      значения; осадки — сумма, порывы — максимум. Вероятность
                      за сутки не вычисляется.
                    </p>
                    <div
                      className="table-scroll"
                      tabIndex={0}
                      role="region"
                      aria-label="Суточная таблица с горизонтальной прокруткой"
                    >
                      <table aria-label="Суточное сравнение">
                        <caption>
                          {METRICS[metric].label}, {unit(metric, mm)} · только
                          полные сутки в сводке
                        </caption>
                        <thead>
                          <tr>
                            <th>Дата</th>
                            <th>Сводка / разброс</th>
                            {FAMILIES.map((m) => (
                              <th key={m.id}>{m.name} · часов</th>
                            ))}
                            {metric === "precipitation" && (
                              <th>Средняя интенсивность, мм/ч</th>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {days.map((day) => {
                            const s = dailySummary(models, day)[metric];
                            return (
                              <tr key={day}>
                                <th>
                                  {day.slice(8)}.{day.slice(5, 7)}
                                </th>
                                <td>
                                  {number(convert(s.median, metric, mm))}
                                  <Spread value={s} metric={metric} mm={mm} />
                                </td>
                                {FAMILIES.map((m) => {
                                  const model = models.find(
                                      (v) => v.id === m.id,
                                    ),
                                    v = model
                                      ? dailyModel(model, day)[metric]
                                      : null;
                                  return (
                                    <td key={m.id}>
                                      {number(
                                        convert(v?.value ?? null, metric, mm),
                                      )}
                                      <span className="spread">
                                        {v?.count ?? 0}/24
                                        {v?.count !== 24
                                          ? " · неполные сутки"
                                          : ""}
                                      </span>
                                    </td>
                                  );
                                })}
                                {metric === "precipitation" && (
                                  <td>
                                    {number(
                                      s.median === null ? null : s.median / 24,
                                    )}
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>
              <Provenance data={data} />
            </>
          )}
        </main>
        <footer>
          <span>Метеорадар · локальный погодный срез</span>
          <span>Open-Meteo / ECMWF / DWD / NOAA</span>
        </footer>
      </div>
    </>
  );
}
