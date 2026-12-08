# A11Y-01 / A11Y-02 — адресное исправление

## Summary

- Отдельный --control-border: light #71817b, dark/system-dark #829994. Применён к select, кнопкам общей группы и поисковому input; декоративный --line не изменён.
- Cooldown и product-error notices — постоянно смонтированные role=status, aria-live=polite, aria-atomic=true. Пустое содержимое не рисует notice. Cooldown сообщает абсолютное время, не секундный countdown; существующий error alert не копируется в эти регионы.

## Evidence

2026-12-03, fixtures only. RED: browser обнаружил минимум1.3648:1; UI regression обнаружил отсутствие role=status. GREEN:
- npm test -- tests/ui.test.tsx -t 'announces partial': 1 PASS,9 намеренно не выбранных.
- npm run test:e2e -- tests/e2e/weather.spec.ts --grep 'AA control borders' --max-failures=1: 1 PASS, обе темы; минимум по select/input относительно surface и page background: light3.69:1, dark5.03:1.
- Проверены fresh→partial/cooldown→expiry→manual refresh/fresh, отсутствие alert для partial, неизменный текст cooldown через61с и отсутствие сетевого запроса при истечении.
- Первоначальная проверка expiry использовала setFixedTime, поэтому Date.now не продвигался; fixture исправлена на clock.install, финальный PASS выше. Это ошибка часов теста, не product cooldown.
- Playwright webServer выполнил production build. Lint/typecheck прошли; существующие предупреждения npm store-dir/Zod PURE/large chunk остались.

Обе регрессии в существующих CI-covered tests/ui.test.tsx и tests/e2e/weather.spec.ts; workflow и зависимости не менялись. DO/geo/live/performance suites не повторялись.

## Merge Danger

Door: two-way. Blast Radius: accessibility.

Нужна независимая QA нового опубликованного SHA. DOM live-region semantics и computed contrast не доказывают фактическую речь screen reader. Screen reader и настоящий zoom остаются blocked/не проверены; полная WCAG2.2AA приёмка не объявляется. Нет изменений источников, облачных ресурсов, публикации, merge/deploy или расходов.

## CI selector regression — 2026-12-03

Main сообщил FAIL CI22345db (run47118773090): старый screen.getByRole('status') стал неоднозначен после добавления постоянных live regions. Исправлен только тестовый выбор stale-статуса по полному текстовому шаблону с числовым возрастом; role=status проверяется явно. Аналогичный browser-selector сужен role+text. Остальные status selectors уже имеют фильтры cooldown/partial. Продукт и новые live regions не изменены.

npm test -- tests/ui.test.tsx — весь файл10/10 PASS. Адресный browser system theme/keyboard/persisted city/offline IndexedDB —1 PASS (fixture-only, production build в webServer). ESLint двух тестовых файлов, Prettier и git diff --check PASS. Это локальная коррекция тестов, не новый remote CI PASS и не полная WCAG приёмка. DO/geo/live/performance suites не запускались.
