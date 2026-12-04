# Meteoradar: служебный read-only preflight

База служебной ветки: `a3df328d407731340fbe0bd96ecf701e98d00dfd`.
Единственный разрешённый application SHA:
`cb440ace1e11f20eccd4c0a838fe5e6c2141b6fe`.
Продуктовый PR остаётся Draft; продукт не импортируется в main.

## Границы

Только ручной `Meteoradar manual preflight` с ветки main после отдельного
scope review, независимого QA/CI и разрешённого merge служебного PR.
Режим по умолчанию — preflight. Проверки ref, workflow SHA и allowlisted
application SHA выполняются до checkout продукта; затем git HEAD проверяется
до любых обращений к Cloudflare. Продуктовый код не исполняется.

Checkout/actions закреплены commit SHA, Python — 3.11.14; runner
ubuntu-24.04 обновляется GitHub и не является immutable image.
Тесты — stdlib, без пакетов, npm, сети и секретов (загрузка Actions/runtime
сама требует GitHub network). Токен передаётся только в env команды
аутентифицированного preflight. Redirect запрещён. Ни headers, ни ответы,
ни произвольные error messages не печатаются: только локальные сообщения,
HTTP status и целочисленные API error codes.

`deploy` всегда завершается BLOCKED до build/секретов. Команды deploy/upload
и publication job намеренно отсутствуют: безопасная реализация пока
невозможна. Зарезервированный build job также fail-closed, не запускает npm.
В будущем нужен отдельный reviewed change: secret-free build, проверенный
readonly artifact config, затем отдельный publication job, без dependency
lifecycle при наличии CF token. Имя Worker строго meteoradar; никаких
preview/custom routes, автоматического deploy или миграций по умолчанию.
Проверка имени и singleton migrations в artifact config пока UNVERIFIED.

## Доказанные API-контракты и ограничения

2026-12-04 прочитан официальный OpenAPI:
https://raw.githubusercontent.com/cloudflare/api-schemas/main/openapi.yaml
(изменяемый источник; не dependency исполнения).
SHA-256 прочитанной схемы: `a8cf638b5c5c4b1a49c022460b6fe7d77baa041d6a37a8a2cd6d8afb66f2eaa9`.
Документационные страницы developers.cloudflare.com вернули HTTP 403.
Официальные исходники документации удалось прочитать через GitHub:
- https://raw.githubusercontent.com/cloudflare/cloudflare-docs/production/src/content/docs/workers/platform/limits.mdx
- https://raw.githubusercontent.com/cloudflare/cloudflare-docs/production/src/content/docs/durable-objects/platform/pricing.mdx

Workers Free: 100 000 requests/account/day, reset midnight UTC; DO Free
останавливает операции соответствующего типа при превышении free limits.
Это общие ограничения продукта, НЕ подтверждение плана или остатка квот
конкретного аккаунта. Проверка двух пользователей остаётся UNVERIFIED.

Используются только документированные GET:
- `/accounts/{account_id}/tokens/verify` — account-owned token, status active;
- `/accounts/{account_id}` — result.id точно равен intended account ID из variable;
- `/accounts/{account_id}/workers/scripts` — инвентарь ID для collision meteoradar;
- `/accounts/{account_id}/workers/subdomain` — существующий workers.dev subdomain.

В схеме scripts list помечен deprecated; unsupported/missing/403 и malformed
response дают UNVERIFIED, а не fallback на запись или другой аккаунт.
Если токен пользовательский, account-owned verify может не поддерживаться:
это BLOCKED, автоматического обхода нет. Нужные read permissions не расширяем.

В схеме существует deprecated GET `/accounts/{account_id}/billing/usage`
с Billing Read и billing timeseries. Он НЕ используется: billable usage
не доказывает остаток всех Workers/SQLite DO free quotas или entitlement.
Workers Free нельзя выводить из бесплатного домена или отсутствия paid
subscription. Достоверного account-level полного контракта для Free/SQLite
entitlement и всех текущих aggregate quotas здесь не установлено.

Поэтому workers_free, sqlite_do, account_quotas, routes, capacity_two_users,
artifact_config всегда UNVERIFIED. Пустые/недоступные данные — не нулевое
потребление. Двум пользователям с малой нагрузкой нельзя обещать достаточность
лимитов без текущего account aggregate и согласованной оценки нагрузки.
Routes/custom domains требуют полного read-only inventory; он пока не реализован.
Даже успешные четыре GET завершают preflight exit 2 / BLOCKED — это ожидаемо.

## Что необходимо до продолжения

1. Main scope review, независимый QA и service CI. Публикация этого изменения
   пока не выполнялась.
2. Объект approved product SHA недоступен для чтения в данном managed checkout:
   git show попытался promisor fetch и получил authentication failure.
   Не копировать продукт из другой области; обеспечить разрешённое object
   delivery. Проверить точный Wrangler config, lock Wrangler 4.170.0 и singleton
   migrations до реализации artifact build. Зависимости не обновлять.
3. После разрешённого merge можно отдельно запустить только read-only preflight.
   Текущий токен, expiry и account state локально не проверялись.
4. Для снятия UNVERIFIED требуются проверяемые официальные API/контракты и
   account evidence; никаких вымышленных billing endpoints, платных услуг,
   повышения прав токена, предположений о нулевой нагрузке.
5. Deploy требует нового явного разрешения exact SHA и reviewed реализации;
   текущий workflow не способен выполнить deploy.

## Локальные проверки

`PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tools/deploy/tests -v`

Все API fixture данные синтетические. Product suite отсутствует в baseline main
и не запускается служебным preflight. Эти тесты не заменяют независимый QA.
