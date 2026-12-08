## Summary

```text
OSM city → administrative children → full relation geometries
  → archived sources + hashes → polygon checks → interior points
  → versioned allowlist + public GeoJSON/ODbL manifest
  → city/district search + SVG map → one chosen-point weather bundle
```

Реализована разрешённая provisional-часть ticket03. Официальная приёмка ticket03 НЕ завершена. Main tracker не изменён.

132 московские записи уровня 8 получены через 12 округов; 18 районов СПб уровня 5 — прямые дети города. Проверено соответствие сохранённой OSM-иерархии, не официальному реестру. Версия: osm-8b5af655cdbc8f99. Две исходные city reference points сохранены и явно отделены от районов.

Карта без тайлов/внешнего сервиса: нейтральные районы, выделение и маркер, hover-названия, drag, zoom 1–8, кнопки и клавиатура. Список — альтернатива выбору на карте. Показатель карты синхронизирован с прогнозом; время карты — часовой срок общего ползунка (не суточное значение). Смена слоя/часа/масштаба не запрашивает новые прогнозы. При смене точки старые значения не подписываются как новая точка. Произвольные координаты и продукты не принимаются; geographyVersion включена в ответ location, server/IndexedDB/query cache keys. Старый клиентский контракт отклоняется.

## Evidence

- **Before:** районный API-тест возвращал 400, клиент отвергал district ID, UI-тест не находил поиск; point-on-surface тест падал на Not implemented.
  **After:** 44 unit/contract/UI PASS; 3 географических теста PASS, включая все 150 исходных геометрий/хешей/точек, соответствие дочерним relations, MultiPolygon и holes.
- npm run format:check — PASS; npm run check — lint/typecheck/unit/geo/build/Worker dry-run PASS до финального JSON import attribute. Затем typecheck и browser build подтвердили корректный Node-compatible JSON import.
- Browser fixtures: 8 существующих сценариев PASS (360/768/1440 light/dark, offline/system, 429). Новый районный сценарий отдельно PASS: Москва/СПб, 132/18 SVG paths, поиск Кунцево, выбор района, keyboard pan/zoom, слои temperature/wind/precipitation, час без новых API-вызовов, Адмиралтейский район, axe без найденных нарушений.
- Промежуточный browser запуск обнаружил обязательный JSON import attribute в Node; исправлен. Два запуска нового сценария падали из-за getByLabel exact для select; заменены на точные accessible-role locators. Не выдаются за успешные запуски.
- Полный OSM экспорт: 18:04:47–18:05:31 UTC 2026-12-02; источники/лицензия/хеши — data/geography/README.md и публичный manifest.
- npm install после закрепления исправленного @xmldom/xmldom 0.9.12: audit 0 vulnerabilities. Ненужные зависимости упрощения удалены.
- Снимки: evidence/geography/mobile-light.png, desktop-dark.png, selected-district.png. Просмотрены mobile-light и selected-district; desktop сохранён из browser suite.
- Live погодные запросы не повторялись: продукты/параметры не менялись, точные новые координаты проверены контрактным тестом. Геоданные реальные, погодные данные browser-проверок — fixtures; рабочий режим остаётся live.
- Новая география подключена к npm run check, поэтому существующий CI будет проверять её без OSM/Open-Meteo запросов. Сам workflow не изменён, remote CI не запускался.

## Merge Danger

**Door:** two-way

Откат кода/географической версии; старые IndexedDB записи не мигрируются и не используются новой версией. Нет изменений инфраструктуры.

**Blast Radius:** geography

Открытые критерии:
1. Официальная сверка состава/названий/иерархии и юридической актуальности обоих городов. OSM полнота не равна официальной полноте.
2. Независимая географическая/UX QA; полная топологическая проверка покрытия города, исходных перекрытий/зазоров, ручная проверка точек (включая воду/эксклавы) не заявляется выполненной.
3. Упрощение НЕ применялось: сохраняем оригиналы. Lazy geographic chunk 1 452,67 kB / gzip 421,55 kB; JS приложения 399,88 kB / gzip 115,33 kB. Предупреждение Vite >500 kB честно оставлено. Performance/mobile-device acceptance и LCP/CLS gate открыты.
4. Глобальная защита публичной погодной квоты не реализована; расширенная allowlist увеличивает возможное число холодных пакетов. Нет prefetch/массового запроса, no retry сохранён.
5. Scope review Main до публикации; независимая QA и remote CI точного опубликованного SHA. Merge/deploy только по отдельному разрешению.

Новые Skills/сервисы/платные ресурсы не добавлены. personal-finance, billing/scopes, Main tracker не изменены. Публикации, merge, deploy, remote dev/preview/versions upload не было.
