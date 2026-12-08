# География v2 — независимая подготовка, 2026-12-04

Историческое evidence коммита a4864fa. Последующее решение пользователя сняло юридический geometry gate и разрешило справочный OSM-набор; текущее состояние см. geography-reference-30.md. Ниже сохранены факты прежнего этапа, не текущие blockers.

## Scope
Main утвердил ТЗ v2 и ADR-003: Москва — административные округа, СПб — административные районы, не МО. Четыре существующих spec/architecture/issues документа обновлены; второго tracker нет.

Реализован resolver persisted location перед первым запросом: текущий ID сохраняется, единственный явно подтверждённый parent mapping принимается только с непустыми source/revision/effectiveDate и существующей московской целевой территорией (не опорной точкой). Неизвестные/повреждённые ID, неподтверждённые/неполные/неоднозначные mappings дают moscow с reason=fallback, не migrated. Canonical записывается до запроса; повторный запуск идемпотентен, ошибки storage безопасны.

Production mapping намеренно пуст: официально подтверждённый пакет mappings ещё не передан. Типизированная таблица — локальный проверенный build input, не пользовательский/сетевой ввод; verified не проверяет достоверность источника автоматически. Положительные mapping fixtures синтетические и существуют только в тестах.

Общие подписи UI/карты/счётчика — «Территория». moscow/spb явно неадминистративные. Поиск по-прежнему фильтрует список, не карту. Внутренние districts, дизайн, погодные вычисления не переименованы/не изменены.

## Что НЕ интегрировано
Старый provisional геонабор пока сохранён без изменения — это подготовка, не целевая география12/18 и не её приёмка. Нет новых полигонов, пересборки каталога или опубликованной кандидатной геометрии. Все текущие ID пока остаются current; проверка всех реальных legacy-ID после их исключения из каталога ещё впереди.
Не менялись generator, data/geography, src/districts.json, public/geography, weather/client/worker/quota, cache keys, DO identity/ledger, инфраструктура и зависимости. Старые прогнозы не копируются. Смена geographyVersion и интеграционные проверки новой allowlist/cache/наполненного ledger ждут нового каталога; это не заявленный PASS.

## Точные blockers (evidence Main)
- 384-РМ/256-РМ доступны лишь через cntd, редакция14.05.2024; актуальность на04.12.2026 не подтверждена.
- Совпадение12/12 состава и132/132 membership не доказывает официальные границы.
- СПб486-93: приложение1 —18 описаний; приложение2 — растр без геопривязки; первичная публикация не получена. Приложения3/4 МО не входят в scope.
- Полигонов округов нет. Union OSM/сравнение двух OSM-наборов доказывает только внутреннюю согласованность.

Для интеграции минимально нужны: принятый Main актуальный перечень12/18 с официальным provenance; реальные валидные геометрии и подтверждение соответствия официальным границам; лицензия/редакция/дата действия; явная полная таблица старый московский ID → целевой ID с подтверждением и provenance. Затем единая генерация каталога/карты/manifest/version, интеграционные тесты и independentQA exactSHA/CI.

## TDD
Изменённые UI/счётчик assertions до реализации: RED (старые подписи).
Resolver сначала воспроизвёл прежний current/fallback; behavioral RED: ожидался new-okrug/migrated, получен moscow/fallback. После реализации — GREEN.
Тесты сохранности существующего поведения (текущие ID, недоступный storage) дополнены без заявления отдельного RED для уже работающих гарантий.

Независимая QA не заменяется этими проверками. Прежний published PASS относится прежней версии. SR/realzoom/account/release gates сохраняются. Публикация, merge/deploy/cloud/расходы не выполнялись.

## Проверки этой delta
- RED: `npm test -- tests/location-migration.test.ts tests/map-marker.test.tsx tests/ui.test.tsx` — старые labels/count падали; первоначально новый модуль отсутствовал. Отдельный behavioral RED после переноса существующего fallback: `npm test -- tests/location-migration.test.ts` — 1 FAIL/2 PASS (new-okrug/migrated vs moscow/fallback).
- GREEN: адресные три файла —22/22 PASS.
- `npm test` —90/90 PASS,7 файлов. Полный unit regression выполнен по TDD gate после изменения initialization перед query; это не повтор runtime DO/geo/live/perf suites.
- `npm run lint`, `npm run typecheck` —PASS.
- `npm run test:e2e -- tests/e2e/weather.spec.ts` —12/12 PASS,2.1мин; production build через webServer. Обе темы360/768/1440, keyboard, поиск/карта и persisted/offline scenario. Существующий provisional каталог, НЕ новые12/18.
- Prettier всех восьми изменённых TS/TSX-файлов и `git diff --check` —PASS.
- `git diff --quiet` для data/geography/public/geography/scripts/catalog/weather/client/worker/quota/dependencies/wrangler —exit0: данные, cache/allowlist/DO boundaries не менялись.
- Исходные логи: /tmp/geo-red.log, /tmp/migration-red.log, /tmp/geo-green.log, /tmp/geo-unit-all.log, /tmp/geo-browser.log.
- Предупреждения: npm store-dir, Zod PURE annotations, bundle >500kB; без изменения зависимостей.

Незатронутые отдельные delivery/runtime DO/geo/live/performance suites не запускались. Remote CI новой delta не проверялся.
