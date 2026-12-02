# Retry-After при деградации — адресный пакет

## Summary

```text
HTTP header (до ветвления статуса) + errors[].retryAfter
  → delivery.retryNotBefore / degradationReasons
  → рядом с Bundle, отдельно от fetchedAt и ageSeconds
  → IndexedDB { bundle, delivery } → fallback / перезагрузка
  → UI блокирует «Обновить» независимо от query.error
  → истечение только разблокирует кнопку, без сетевого запроса
```

Область: client, связанное состояние App, адресные тесты. Карта, география,
метеорологические формулы, Worker/API, зависимости и инфраструктура не меняются.

- Retry-After: целые неотрицательные секунды либо HTTP-date (IMF-fixdate).
  Выбирается максимальный deadline заголовка и валидных errors[].retryAfter,
  включая ошибки HTTP. Некорректный заголовок игнорируется; для 429 без
  пригодного deadline применяется прежний безопасный default 60 с.
  Валидный ноль/прошедшая дата не продлевают cooldown.
- Причина доставки отделена от источниковых errors Bundle. HTTP200 partial/stale
  не маскируют ограничение. На сетевом отказе доступен кеш не старше 6 часов.
- Старые bare-Bundle записи IndexedDB читаются без миграции БД; новые записи
  содержат envelope. Cooldown сохраняется даже без пригодного прогноза.
- fetchedAt не обновляется при чтении кеша. Возраст fallback — максимум
  сохранённого ageSeconds и истекшего времени с исходного fetchedAt.
  Повторное чтение errors не запускает заново их относительный retryAfter.
- Таймер UI изменяет только часы/доступность кнопки. Polling, retries,
  refetch-on-focus/reconnect/mount по-прежнему отключены.

## Evidence

- **Before:** адресные client-регрессии обнаруживали отсутствие delivery на
  200 partial/stale и потерю HTTP-date при 429. Исходная реализация читала
  числовой заголовок только при !ok; fallback возвращал Bundle без cooldown.
- **After:** `npm run lint` и `npm run typecheck` — PASS.
  `npm test -- tests/client.test.ts tests/ui.test.tsx` — 29 PASS (20 client + 9 UI),
  2026-12-02 19:29 UTC. Проверены секунды/HTTP-date, malformed/expired/zero,
  429/503 без кеша, errors[].retryAfter, partial/stale и сохранение ageSeconds.
- `npm run test:e2e -- tests/e2e/delivery.spec.ts --max-failures=1` — 4 PASS,
  exit 0, 1.2m. Сборка приложения выполнена webServer этого запуска.
  Partial/stale 200 и 429 с кешем/без: настоящий IndexedDB, сохранённый deadline,
  исходный fetchedAt, reload без API, истечение без API, ручное обновление.
  Лог среды: `/tmp/retry-browser-final.log`; сценарии — tracked
  `tests/e2e/delivery.spec.ts`. Только fixture-route; live/geo/map suites не
  запускались. Неизменные UI-интеграции проверены вместе с изменённым клиентом.
- Предыдущий объединённый запуск прерван лимитом tool после 3 browser PASS;
  не считается завершённым. Финальный отдельный запуск выше завершён целиком.
  Исправлена nullable-аннотация теста после первого typecheck; финальный PASS
  относится к исправленной версии. Нефатальные предупреждения npm store-dir,
  Zod PURE annotations и существующий large chunk остаются; performance не
  заявляется проверенным.

## Merge Danger

**Door:** two-way

Откат исходников; новая запись кеша использует envelope без изменения версии БД.
Старая версия клиента отвергнет envelope и запросит данные заново. Кеш опционален.

**Blast Radius:** delivery

IndexedDB best-effort: при блокировке/очистке хранилища cooldown работает в текущем
UI, но не гарантируется после перезагрузки. Часы устройства могут быть неверными;
это не глобальная или межустройственная защита квоты. Независимая QA нового SHA
и scope review Main ещё требуются. Полная география, пространственные/временные
критерии карты, performance, глобальная квота и приёмка исходного ТЗ этим пакетом
не закрываются. Публикация, merge и deploy не выполняются.
