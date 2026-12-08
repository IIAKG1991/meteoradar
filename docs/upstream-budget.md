# Singleton upstream budget — локальная реализация

## Summary

```text
Worker fresh PoP cache → ответ без DO/outbound
cache miss → DO.fetchBundle({locationId, geographyVersion})
  → фиксированный allowlist + валидные budgets
  → SQLite transaction: clock + cleanup + reserve pending(4)
  → await storage.sync() → два фиксированных upstream внутри DO
  → оба исхода определены: completion timestamp + durable sync
  → иначе pending без истечения
Worker → нормализация / допустимый stale с исходным fetchedAt
```

Worker не получает permit, не строит upstream URL и не вызывает fetch провайдера. Production outbound только через UpstreamBudget → fetchProducts. Переданные URL, координаты, стоимость, поля и модели не принимаются. Внутренний POST body ограничен 512 байтами; разрешены ровно locationId и актуальная geographyVersion. Upstream: manual redirects без следования, timeout 8 с, максимум 1 000 000 байт тела на продукт; ошибка/обрыв/превышение не запускают retry. Даже error body читается bounded до признания ответа завершённым.

Binding UPSTREAM_BUDGET, class UpstreamBudget и migration upstream-budget-v1 объявлены только локально. Singleton identity meteoradar-upstream-budget-v1 постоянна для всех районов, PoP и версий каталога. Не менять namespace/identity и не удалять storage для обхода бюджета. Старые reservations/clock из предыдущего локального варианта импортируются однократно как pending с сохранением clock high-water mark.

## Versioned cost policy

Main принял policy 4 units/пакет с предпосылкой применимости опубликованной формулы; точный deployment SHA провайдера не доказан и не требуется выдавать его за известный.

Официальный revision: ce30111954e18f7210e8979e06853e535b160350, 2026-12-03T10:45:29Z:
- https://github.com/open-meteo/open-meteo/blob/ce30111954e18f7210e8979e06853e535b160350/Sources/App/Controllers/ForecastapiController.swift — строки18–28: оба routes; 293–310: сумма hourly/minutely/current/daily × число членов domains; 2379–2432: наши deterministic domains имеют 1 member.
- https://github.com/open-meteo/open-meteo/blob/ce30111954e18f7210e8979e06853e535b160350/Sources/App/Helper/Writer/ForecastApiResult.swift#L251-L261 — weight=max(1,V/10,days/14*V/10) на location.
- https://github.com/open-meteo/open-meteo/blob/ce30111954e18f7210e8979e06853e535b160350/Sources/App/Helper/Vapor/ApiKeyManager.swift#L212-L228 — error cost1; successful query weight, X-RateLimit-Cost.
- https://github.com/open-meteo/open-meteo/blob/ce30111954e18f7210e8979e06853e535b160350/Sources/App/Helper/Vapor/RateLimiter.swift#L191-L200 — начисление при completion.
- https://open-meteo.com/en/pricing и https://open-meteo.com/en/terms, HTTP200 2026-12-03: дробный учёт, 600/min,5000/hour,10000/day,300000/month, noncommercial free и CC BY4.0.

Контракт: одна точка, 169 отметок (7 дней+правая граница), ms/Europe/Moscow; forecast: 8 hourly × ecmwf_ifs025,icon_global,gfs_global = 24/10=2.4; gfs: 1 hourly precipitation_probability+8 current = max(1,9/10)=1. Итого3.4, резерв4 (также покрывает ошибки по описанной формуле). Изменение URL-контракта требует нового review стоимости. Runtime-тест проверяет точные models/hourly/current, единицы, timezone и 168-часовую разность границ. Ни чужое использование API, ни изменение провайдером формулы этим не контролируются.

## Окна, persistence, ошибки

UPSTREAM_LIMITS локально задан: minute300/hour2500/day9000. Валидатор принимает только положительные неубывающие целые, не выше этих policy maxima; отсутствие/повреждение конфигурации закрывают upstream. Pending учитывается целиком во всех окнах без срока освобождения. Completed учитывается в (now-window,now] для окон60/3600/86400с. После обоих определённо завершённых ответов полный резерв удерживается от общего completion, без возврата даже при HTTP429/ошибке. Timeout, прерванное/непонятное тело, crash оставляют pending; automatic expiry/admin reset не реализованы.

SQL read/check/write идут transactionSync без await. Перед outbound — storage.sync; при ошибке outbound не начинается. Concurrency во время fetch допускается, но каждый пакет уже зарезервирован. Cleanup удаляет только completed старше суток, без cron/alarm. Clock high-water и quarantine persistent: rollback/некорректный timestamp закрывают дальнейший доступ без автоматического восстановления. Необнаружимый forward jump не решён: предпосылка — корректные runtime-часы. Не вводились произвольные пороги, объявляемые доказанной защитой.

Retry-After для completed exhaustion рассчитан по освобождению достаточного бюджета во всех окнах; при pending/quarantine/ошибке 60с — cooldown, НЕ обещание доступности через минуту. Клиент не выполняет запрос автоматически после истечения. Worker использует старые продукты только до MAX_STALE6ч и не обновляет их fetchedAt; fresh cache TTL30мин не расходует бюджет.

31×9000=279000 ниже300000 при периоде не длиннее31×24ч и корректной учётной модели. Это не реализованный месячный счётчик провайдера. Номинальный запас21000 не зарезервирован для других потребителей. App-only ledger не гарантирует потолок provider-account/IP и момент получения/начисления провайдером при неизвестной задержке сети.

## Evidence

Сохранённые результаты финального кода 2026-12-03:
- npm test -- tests/quota.test.ts tests/worker.test.ts: 29 PASS (13 quota,16 Worker).
- node --test tests/runtime/quota.test.mjs: 4 PASS в настоящем workerd, через установленный Miniflare и fixture outboundService; два фиксированных fetch, persistent exhaustion после dispose/restart, concurrency, отклонение лишних inputs, timeout pending после restart и upstream429 без retry/refund.
- npm run lint / npm run typecheck: PASS. После этих проверок — документация и Prettier-only форматирование quota.ts, без изменения поведения.
- Финальные npm run build и npm run worker:dry PASS: Wrangler распознал SQLite DO binding и budgets300/2500/9000; --dry-run: exiting now. Prettier изменённых исходников/тестов/конфига и git diff --check PASS. Нефатальные npm store-dir, Zod PURE annotations и существующий large chunk остались.

Node SQLite отдельно проверяет границы completion окон, неистекающий pending, rollback quarantine, legacy import, close/reopen и failure durable barrier. Worker unit tests используют fixtures, memory cache и тестовый adapter; production Worker не имеет этого adapter. Реальный workerd SQLite persistence/concurrency не подменены mock. Но injection disk failure/clock использует Node test storage, не реальный отказ диска Cloudflare. Резкое убийство процесса посреди fetch не воспроизводилось; timeout с дальнейшим restart воспроизводился.

Miniflare установлен транзитивно lockfile; новые зависимости не добавлялись. API установленной версии использует exported convertV4MiniflareOptions; для restart требуется resourcePersistencePath (старый durableObjectsPersist адаптер не сохранил). Два первоначальных schema-error и ошибочная restart-настройка исправлены до PASS, не представлены как успешные проверки. Outbound целиком fixture-подмена тестового runtime, без production URL override и live запросов.

Runtime suite включён в существующий CI workflow командой node --test tests/runtime/quota.test.mjs; удалённый результат CI нового SHA ещё не проверен. Старый remote CI/QA b6f49ad не покрывает этот код. Нет production telemetry, подтверждения фактического Free-плана/остатка, независимой QA/CI нового SHA. Browser/geo/live suites не повторялись.

## Merge Danger

**Door:** исходники обратимы, состояние бюджета нельзя сбрасывать ради rollback.

**Blast Radius:** upstream

Потенциально бессрочное исчерпание из-за uncertain pending — сознательный fail-closed компромисс, без обхода. Нужен отдельный согласованный путь восстановления, если такой отказ случится; сейчас его нет. Ограничения аккаунта Workers/DO общие с другими приложениями: personal-finance не изменён, но риск конкуренции ресурсов остаётся. Бесплатность данных не равна гарантии доступности/нулевым расходам при смене плана. Никаких ресурсов/remote dev/upload/deploy/publish/merge не выполнялось. География/topology/performance/manual a11y и release gates не закрываются этим пакетом.
