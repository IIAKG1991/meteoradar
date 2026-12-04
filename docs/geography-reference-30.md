# Справочная география12+18 — 2026-12-04

## Решение и источники
Пользователь снял юридический geometry gate. Реализованы12 административных округов Москвы и18 административных районов Санкт-Петербурга (не МО). Две городские опорные точки moscow/spb отдельно, всего32 locationId.
Границы справочные, по данным OpenStreetMap; не предназначены для юридического определения границ. ©OpenStreetMap contributors, ODbL1.0; https://www.openstreetmap.org/copyright.
Яндекс использовался только как заданный пользователем ориентир уровня детализации; геометрии/изображения оттуда не копировались, сетевых запросов к нему не было.

Поскольку polygon union-инструмент не установлен, выбран разрешённый bounded путь: ровно12 GET к https://api.openstreetmap.org/api/0.6/relation/<id>/full.json с User-Agent/паузой, без credentials. Времена/версии/хеши — data/geography/okrug-sources.json. Все18 исходников СПб и150 исторических raw полигонов сохранены без изменения;150 повторно не загружались. Юридический поиск не выполнялся.
Состав12/18 — сохранённая OSM-иерархия children-metadata.json. Membership новых окружных relations сравнивается с сохранённым132→12. Main принял этот mapping со сверкой12/12 и132/132 с384-РМ для справочной навигации; это не юридическая гарантия. У геометрий нет установленной юридической даты действия; manifest effectiveDate=null, даты получения и per-relation revisions указаны.

## Реализация
- Генератор выбирает12 окружных relations уровня5 и сохранённые18 районовСПб уровня5; raw SHA/tainted/admin_level/membership проверяются.
- Три согласованных артефакта: src/districts.json, public/geography/districts.json, public/geography/manifest.json.
- Версия: osm-191edf5b61901f32 (прежняя osm-8b5af655cdbc8f99).
-35 976 вершин,8 MultiPolygon,1 внутреннее кольцо. Без упрощения/округления; polylabel + строгий point-in-polygon.
- В каталог включена таблица132 legacyParents с provenance. Resolver до запроса переносит все132старых московских ID; текущие18СПб/12округов/2reference остаются current; неизвестные fallback moscow, не migrated.
- UI: общий термин «Территория», названия округов Москвы/районовСПб, явная справочная подпись и ODbL. Поиск фильтрует только список, карта сохраняет12/18; debounce/reset, keyboard, слои/формулы сохранены.
- Старые прогнозы не переносятся; IndexedDB/Worker/TanStack version+id неизменны. Старые записи не удаляются, но не используются как прогноз новых территорий.
- DO singleton meteoradar-upstream-budget-v1 и ledger не менялись/reset не выполнялся. Новая география подключается через общий LOCATIONS; сервер отвергает132legacy-ID и старую geographyVersion.

## Топология и визуальное evidence
30/30 геометрий валидны и точно равны преобразованным OSM full sources;30/30 точек строго внутри. Self intersections=0, proper межтерриториальные crossings=0. Диагностическая сетка0.01° (~0.6км по долготе и1.1км по широте):18 872пробы,5 984покрытые, interior overlaps=0. Покрытие Москвы сравнено со всеми132старыми геометриями: missingCoverage=0, addedCoverage=0 на выборке. Все132старые внутренние точки попали именно в mapped округ.
Первоначальная диагностика пересечений нашла12 near-endpoint hits на общей границе САО/СЗАО. Координаты исходных концов совпадали точно; дробные позиции отличались от1 из-за float арифметики библиотеки. Диагностика исключает только пары с точно общим endpoint (такие прямые сегменты не имеют proper crossing); независимые квадратные fixtures проверяют, что касание проходит, настоящий crossing отклоняется. Геометрии ради теста не менялись.
Осмотрены browser overview обеих карт: Москва с юго-западным расширением и отдельным Зеленоградом на северо-западе; СПб с западным побережьем/Кронштадтом, северо-западным Курортным и южными/юго-восточными районами. Крупных перестановок/пропусков на изображениях не обнаружено. Это авторская визуальная проверка, не independentQA и не кадастровая сверка.

## Проверки и границы доказательства
RED: новый count ожидал30, получал150; migration ожидал parent/migrated, получал old/current; API ожидал400 для legacy-ID, получал429 после допуска старого ID; новый UI city heading отсутствовал.
GREEN unit: npm test —94/94,7 файлов. Включает132migration/132API-rejection и заполненный SQLite ledger, old-version400, new-version429 при исчерпанной квоте без outbound, singleton identity, неизменность строк budget. Client contract отвергает старую geographyVersion. Worker cache прежней версии не используется даже для retained moscow.
Geo: npm run geo:test —4/4 PASS, включая topology/coverage diagnostics. Повторная генерация трёх артефактов побайтово идентична.
Первый browser запуск:12PASS/1FAIL нового теста — exact getByLabel не находил вложенный select; accessibility snapshot показывал правильный combobox и выбранный Западный округ, запрос был уже canonical. Заменён только selector на getByRole(combobox, exact name), как в существующих тестах; assertions миграции/cache не ослаблены.
Финальный npm run test:e2e -- tests/e2e/weather.spec.ts —13/13 PASS,1.9мин, fixture-only; включает production build. Новый browser case проверяет canonical первый запрос, отсутствие переноса старых IndexedDB прогнозов, сохранение старых ключей и offline reuse только новой версии.
npm run lint/typecheck, Prettier изменённых TS/TSX/mjs и git diff --check —PASS. Предупреждения: npm store-dir, Zod PURE, bundle>500kB; без новых зависимостей.
Снимки: docs/evidence/moscow-12-reference.png и docs/evidence/spb-18-reference.png.
Первичные логи: /tmp/geo-v3-red.log, /tmp/geo-api-red.log, /tmp/geo-geometry-red.log, /tmp/geo-v3-ui-red.log, /tmp/geo-v3-unit.log, /tmp/geo-v3-topology-final.log, /tmp/geo-v3-browser.log (первый FAIL), /tmp/geo-v3-browser-final.log (GREEN), /tmp/geo-v3-rebuild.log.
git diff --quiet против a4864fa для quota/worker/client/weather/styles/dependencies/wrangler вернул0 — runtime, формулы, дизайн и инфраструктурные декларации неизменны.

Незатронутые отдельные runtime/live/performance suites не запускались. Не устанавливались зависимости/Skills; конфигурация OpenClaw/инфраструктура/тайлы не менялись. Публикации/merge/deploy/cloud/расходов нет.

## Residuals
Сетка не доказывает отсутствие всех субкилометровых ошибок; OSM-снимок не атомарен и может содержать неточности. Нужна independentQA точного опубликованного SHA и CI после scope review Main. SR/realzoom/account/release gates сохраняются. Новая география не заявляется юридически точной.
