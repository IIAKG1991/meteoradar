# Начальный debounce сбрасывал выбранный час

## Summary

Причина CI dc4a9c8 (run47120095280): effect [location] запускал таймер300мс и на первом mount при location===active. Если forecast уже загружен и пользователь нажал ArrowRight, setSelected(0) в таймере отменял выбор1. Это воспроизведённая гонка состояния продукта, не объявленный без доказательств flake.

Минимальный fix: для уже активной точки сохранять настройку без таймера/сброса. Для реальной смены точки debounce300мс и reset сохраняются; active добавлен в зависимости effect. Новые live regions не изменены; старые keyboard assertions не ослаблены и искусственная задержка перед ArrowRight не добавлена.

## Evidence

Детерминированная browser-регрессия: замороженные timers, fixture response и flush1мс для Query notifications; max23, focus, настоящий ArrowRight → значение1; продвижение301мс → значение должно остаться1. До исправления последний assert получал0. Первый диагностический вариант не выполнял flush notification timer и не находил slider; это не использовано как доказательство product failure.

Новая регрессия в CI-covered tests/e2e/weather.spec.ts. npm run test:e2e -- tests/e2e/weather.spec.ts tests/e2e/delivery.spec.ts — 16/16 PASS, 2.9m, включая все размеры/темы, map-сценарии внутри обязательного полного weather suite и 4 delivery. Production build выполнен webServer. ESLint App/test, typecheck и git diff --check PASS; форматирование Prettier применено. Сохранены предупреждения npm store-dir/Zod PURE/large chunk. Ни live погодных запросов, ни отдельных DO/geo/performance suites, ни публикации/deploy не выполнялось.

## Merge Danger

Door: two-way. Blast Radius: selection.

Нужны scope review Main и CI/независимая QA опубликованного SHA. Это не полная WCAG-приёмка; настоящий screen reader/zoom остаются отдельными gates.
