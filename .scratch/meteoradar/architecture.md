# ADR-001 — Meteoradar

Статус: утверждено Main 2026-12-02 в пределах утверждённого ТЗ.

## Размещение и стек
Один Worker meteoradar со static assets и /api/v1/forecast на существующем workers.dev аккаунта personal-finance, Workers Free. personal-finance не изменять. Никаких Pages/KV/D1/R2/Durable Objects/cron/платных сервисов. React, TypeScript strict, Vite, CSS variables, SVG/d3 для графиков и географии, Zod, TanStack Query, IndexedDB; стандартный Fetch и Cache API Worker. Vitest/Testing Library/Playwright/axe; совместимые версии закрепить lockfile. Не устанавливать новые Skills.

## Данные
Research commits 800b36a и afd5115 содержат реальные пробы обоих городов. /v1/forecast: ecmwf_ifs025,icon_global,gfs_global; hourly temperature_2m,apparent_temperature,relative_humidity_2m,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation. /v1/gfs models=gfs_global: hourly precipitation_probability плюс current восьми полей. GEFS probability — >0.1 мм за предыдущий час, не голосование моделей. Current — модельная оценка GFS, не наблюдение/консенсус. Интервал current=900 секунд не означает часовую сумму осадков. issuedAt=null, generationtime_ms не выпуск. UTC внутри, Europe/Moscow UI. IFS025 0.25°, нативно 3/6ч; ICON документация 11/13 км, 1/3ч; GFS переменные 0.11/0.25°, 1/3ч: раскрывать интерполяцию и неопределённые метаданные.

## API и вычисления
GET /api/v1/forecast?locationId=<allowlist>. Не принимать произвольные upstream/координаты/модели. Продукты hourlyModels/current/probability раздельны с fetched/valid/issue, единицами, координатами, свежестью/ошибками. Медиана/min/max/N отдельно по каждому скаляру и сроку, один голос на семейство. Круговой ветер, без линейных min/max, неопределённость при штиле/компенсации. N=0 нет данных; N=1 сравнение недоступно. Разброс не доверительный интервал. Суточные осадки (D00,D+1 00], мгновенные [D00,D+1 00); сначала дневной агрегат каждой модели, затем сводка. 7 дней сегодня+6, запрос дополнительной правой границы. Probability не суммировать и не заменять суточной вероятностью через max. Apparent temperature как производное провайдера с оговоркой методики. Null не ноль.

## Кеш, безопасность и расходы
Два HTTP на холодный пакет выбранной точки; оценка 3.4 quota calls. TTL30m, Cache API PoP-local, не глобальный limiter. Никакого polling/автоповторов/массовой загрузки районов; debounce и dedupe best-effort. 429/Retry-After, stale с возрастом, временные пределы, недоступность отдельных частей. Смена слоя/времени без сети. Личный бюджет 100 холодных пакетов/сутки — ориентир, не гарантированный потолок. Лимиты тела/таймауты, фиксированные upstream, CSP и отсутствие секретов в bundle.

Отклонение от предложения Architect: обязательный личный bearer-token НЕ утверждён и не добавляется в пользовательский сценарий. Локальная разработка не зависит от него. Защита публичного погодного API и подтверждение бесплатных лимитов — release gate; не заявлять жёсткий глобальный лимит без механизма. Не добавлять аккаунты или новые расходы.

## География и первый срез
Две reference-point записи из research (55.7558/37.6173 и 59.9343/30.3351), явно «Проверочная точка города; районный каталог пока не подключён», допустимы только как промежуточный срез. Они не заменяют полное ТЗ. OSM 132+18 кандидатов сверены только со вторичными таблицами. Официальное подтверждение и реальные полные геометрии/внутренние точки остаются gate районной приёмки и релиза, не A/B погодных функций. Никаких фиктивных полигонов. Карта позже: SVG реальные границы, маркер выбранной точки, нейтральные остальные районы, no tiles/no high-resolution paint.

## Проверки и выпуск
Локальный CI: lint/typecheck/unit/contract/build/Worker local/Playwright/axe; fixtures только в тестах, live только ограниченный smoke. 360/768/1440, light/dark/system, клавиатура/таблицы. Историческая точность только feasibility, без обученных весов. Draft PR после scope review Main, независимая QA на опубликованном SHA, CI только в бесплатных пределах. Подготовить workflow_dispatch expected_sha с pin tooling, guards и секретом CLOUDFLARE_API_TOKEN + var CLOUDFLARE_ACCOUNT_ID штатного GitHub Actions пути. Не запускать deploy, preview/remote dev/versions upload; merge/deploy отдельно разрешает пользователь на конкретный SHA. Отсутствие токена meteoradar не блокирует локальную разработку.

## ADR-002 — узкое исключение: общий upstream-бюджет (Main, 2026-12-03)
Пользователь разрешил локальную реализацию единственного SQLite Durable Object для общего upstream-бюджета meteoradar. Это исключение только из запрета DO в ADR-001; другие ресурсы, платный тариф, облачное создание ресурсов, merge/deploy не разрешены. Локальные декларации binding UPSTREAM_BUDGET и SQLite migration допустимы, но не являются выполненной миграцией.

Одна постоянная identity meteoradar-upstream-budget-v1 для всех точек, версий географии и пользователей. В одной долговечной транзакции проверять окна 60/3600/86400 секунд и резервировать пакет до upstream; отказ/нет binding/нет валидной конфигурации — fail closed. Нет возврата резерва после ошибок. Cache hit не резервирует; stale сохраняет исходный возраст, отказ несёт Retry-After, автоматических повторов нет.

Main утвердил versioned engineering policy: резерв 4 quota units по официальному исходному коду Open-Meteo revision ce30111954e18f7210e8979e06853e535b160350 и фиксированному контракту двух URL. Это предпосылка применимости опубликованной формулы, не доказательство deployment revision провайдера. Рабочие rolling budgets: 300/min, 2500/hour, 9000/day. Пользователь после оценки нагрузки/альтернатив подтвердил сохранение Open-Meteo.

Upstream выполняется только singleton DO, Worker получает результаты, не переносимый permit. Вход — только locationId и geographyVersion, URL строятся внутри DO. Pending резерв долговечен до outbound, учитывается во всех окнах без истечения; после обоих завершённых ответов отсчёт окон начинается от completion. Timeout/crash/неопределённый исход не освобождают pending автоматически; admin reset/bypass отсутствует. Ошибка durable sync — запрет outbound. Rollback/выявленная некорректность часов переводят ledger в persistent quarantine; предполагаются корректные runtime-часы, защита от необнаружимого forward jump не заявляется.

Гарантия app-only dispatch/completion ledger не равна provider-account ceiling или потолку времени получения запросов провайдером. Shared account, чужой трафик, сетевые задержки, 429 и free-account limits остаются отдельными рисками. Подробности: docs/upstream-budget.md; оценка нагрузки/альтернатив: docs/api-capacity-and-alternatives.md. Новые облачные ресурсы, merge/deploy и платные действия не разрешены.
