# Current release phase — 2026-12-08 (supersedes historical admission below)

**Build admission READY for review; deployment BLOCKED, not first-create.**
The operator authorized the modernized product, a new build, and an update of the
existing meteoradar Worker on Workers Free ($0). Main owns independent QA, CI,
squash merge, dispatch and live release. This change performs none of those actions.
No infrastructure, security, tokens, budget, personal-finance, routes, DO migration
or ledger changes. No further GraphQL investigation or product-suite reruns.

## Exact product and inherited evidence

Build only `0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51` (merged product).
Local checkout verified that exact HEAD and tree
`fdf93bebd8459e2aca6836f66de926623f888f26`.
Main reports this tree equals reviewed head
`6c9ac42ea62605bbbf9ee45edfe6a6d619a55086`; CI `48078585363` succeeded
on the reviewed head, source QA PASS, prior behavioral QA applicability accepted
by Main. Those are inherited evidence, not new independent checks here.

Live previous product is `cb440ace1e11f20eccd4c0a838fe5e6c2141b6fe`,
deploy run `48064830044`, URL https://meteoradar.iiakg.workers.dev.
Old build `48057359819` / artifact `16166490851` / manifest
`bd6ac9d26895edf8d06bbcc442340824c9496f6336f94003dd68997beaea8726`
is NOT this release. Its executable deployment pins are removed.
Dashboard evidence supplied via Main: Free unchanged, requests 0/100000 and no DO
before the first deploy, iiakg subdomain; simplified admission authorized.
Exact current DO usage remains UNKNOWN. Historical absence is not an update gate.

## Two-phase execution

1. After independent service QA/CI and Main merge, dispatch
   `meteoradar-release.yml` on **main**, `mode=build`,
   `application_sha=0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51`.
   No Cloudflare credentials enter build. Existing locked Wrangler 4.170.0,
   ignore-scripts installation, isolated dry-run, exact file inventory, manifest
   hashing, immutable upload and provenance remain unchanged. This workflow does
   not run product tests. Build completion has NOT been observed yet.
2. Record successful run ID, attempt, service head SHA, artifact ID, expiry,
   resolved Node version and external manifest SHA256 from the job summary.
   New values are **UNKNOWN**; no placeholder or previous artifact can authorize
   deployment. Artifact retention is one day: arrange review within that window;
   expiration is a hard stop, not automatic rebuild authorization.
3. A separately reviewed final-pin change must restore the exact original-run
   verification (repository, workflow path, event, main branch, successful completed
   run, service SHA, attempt, artifact ID/name/workflow_run SHA, non-expiry), pinned
   download and external manifest verification **before** tooling installation.
   Install Wrangler from this product's approved lock with scripts disabled,
   check 4.170.0, then and only then enter the CF credential step. Use the retained
   consumer (`--no-bundle`, isolated HOME, sanitized environment). Never rebuild
   or install anything while CF credentials are present.
4. That change must replace first-create with a bounded **existing-owner** gate.
   Main should recover the deployment/version identity emitted by successful
   deploy run `48064830044` (existing release receipt/log, not infer from hostname).
   Compare it with the current deployment using the documented read-only
   Workers Deployments endpoint
   `GET /accounts/{account}/workers/scripts/meteoradar/deployments`;
   accept only the recorded deployment/version at 100%, not unknown or split
   versions. Verify account `iiakg` with existing subdomain GET and target
   settings via `GET /accounts/{account}/workers/scripts/meteoradar/settings`,
   including existing UPSTREAM_BUDGET class/namespace identity and migration tag.
   Preserve that identity; do not delete/recreate/migrate the ledger.
   This is a bounded verification plan, NOT an implemented or live-tested gate.
   **Blocker:** prior deployment/version ID and current settings/namespace
   evidence were not supplied here. No Cloudflare calls are authorized in this
   task. If the existing read-only API is unavailable or malformed, stop with
   that observed error; do not invent token requirements or widen permissions.
   Same name/subdomain alone never proves ownership. Missing Worker also blocks
   this update; no implicit first-create fallback. Check ownership immediately
   before the authorized update; unexpected intervening change blocks.
5. After update, read back iiakg and target workers.dev=true/previews=false,
   compare deployed version with the new release receipt, then browser acceptance.
   Ambiguous mutation: status first, no blind deploy retry. Existing status and
   manual-off remain usable and preserve DO data; manual-off is not rollback.

The workflow guard rejects deploy before checkout; no deploy job or credentialed
upload exists in this phase. Direct release CLI/deploy and verify-source fail
closed with FINAL_ARTIFACT_UNPINNED. This is intentionally executable build
admission, **not an UPDATE implementation or deploy-ready claim**.

Offline verification: RED reproduced obsolete build admission and old-artifact
acceptance; GREEN `python3 -B -I -m unittest discover -s tools/deploy/tests -v`
(60 tests). This is author verification, not independent QA or live release proof.

---

# Meteoradar: ручные release evidence (service-only)

База: `85c1ee564a0b5f20e32441cff651d64124f293f6` (service PR #2 уже merged).
Approved product: `cb440ace1e11f20eccd4c0a838fe5e6c2141b6fe`; product PR #1 остаётся Draft.
Это **частичная подготовка**, не готовый deploy workflow.

## Что сохранено и что добавлено

Только workflow_dispatch с main. Guard проверяет workflow revision, ref и
allowlisted application SHA до checkout; оба checkout HEAD проверяются до
продуктового исполнения/CF credentials. Actions закреплены SHA.
GitHub Actions остаётся с согласованным hard stop $0; exhaustion не обходить.

- `preflight`: прежние четыре read-only GET. Их успешный run 47330151152
  от 2026-12-04 11:59 UTC уже известен; без новой причины повторять не нужно.
- `ready`: новый read-only GraphQL schema discovery с существующим токеном.
  Не повторяет четыре GET. Находит datasets через query root → viewer →
  accounts, раскрывает реальные aggregate type names и поля. Выводит timestamp,
  начало текущего дня UTC и явно **не выдаёт schema за usage**.
  HTTP/GraphQL ошибки, отсутствующие типы и malformed responses — BLOCKED,
  не нулевое потребление. Произвольные remote errors и credentials не печатаются.
- `build`: exact product checkout → npm ci (devdeps, ignore-scripts) →
  npm run build → pinned local Wrangler 4.170.0 dry-run/outdir в отдельном
  network namespace → immutable GitHub artifact с собственным SHA256 manifest.
  CF credentials отсутствуют во всём job. Никаких product suites.
- `deploy`: по-прежнему BLOCKED до реализации проверенных account gates.
- `status`: GET-only чтение meteoradar workers.dev/previews, строгие boolean
  поля, без write-запросов и без произвольных remote messages.
- `manual-off`: отдельный ручной режим, проверяющий main/workflow/service HEAD,
  выключающий только meteoradar workers.dev и previews с read-back. Нет
  DELETE, удаления/reset DO или доступа к personalfinance. При неоднозначном
  сетевом результате сначала read-only проверка состояния, не слепой retry.

## Artifact

Release-only конфигурация генерируется служебным кодом, не изменяя product
source: meteoradar, compatibility_date 2026-01-14, ASSETS SPA/run_worker_first,
строго UPSTREAM_LIMITS minute=300/hour=2500/day=9000, единственный
UPSTREAM_BUDGET/UpstreamBudget и SQLite migration upstream-budget-v1.
workers_dev=true, **preview_urls=false до первой публикации**, source maps off.
Нет routes/domains/env/других bindings/migrations/build hooks.

В build проверяется local Wrangler version и наличие --dry-run, --outdir,
--no-bundle в pinned CLI help. Это будущая Actions-проверка, **не локальный PASS
CLI 4.170.0**. Network namespace — жёсткий запрет сети при bundling; отсутствие
поддержки runner завершит build ошибкой, fallback без изоляции отсутствует.
Обязательный output bundle/worker.js проверяется, а не угадывается при публикации.

Manifest включает проверенный `git rev-parse HEAD` application checkout,
сравнённый с approved allowlist, фактически resolved `node --version` (v24.x.y)
и SHA256 каждого файла. Версии Node/Actions не изменены; запись resolved версии
не превращает rolling Node 24/runner в immutable environment. verify требует
внешний expected SHA256 самого manifest (будущий job output, не файл из того
же artifact), точный inventory, точную release config и отсутствие symlinks/
special files. Изменённые, отсутствующие и дополнительные файлы блокируются.
Artifact upload v4 immutable, overwrite=false, retention 1 day.
В `release.py` реализован внутренний consumer: повторная проверка внешнего digest,
точного inventory/config и pinned preinstalled Wrangler, запуск absolute local Node
с `deploy --config ... --no-bundle`. Минимальное окружение без NODE_OPTIONS,
без npm/download/lifecycle, с подавлением потенциально чувствительного CLI output.
HOME/XDG_CONFIG_HOME/XDG_CACHE_HOME направлены в отдельный временный каталог,
удаляемый после subprocess (включая failure); пользовательский Wrangler home
не наследуется.
Это библиотечный primitive, **не разрешение публикации**: в workflow он пока не
подключён, публичный deploy entry всегда BLOCKED. Будущая интеграция должна передать
same-run digest через trusted job output, установить Wrangler до credentials,
проверить свежие account gates и collision непосредственно перед вызовом.
`verify_public` проверяет target workers.dev enabled и previews disabled строго
по boolean response. Это не доказательство отсутствия zone routes/custom domains;
их полная target-specific проверка остаётся отдельным обязательным gate.

## Известные доказательства и реальные пробелы

- Пользователь подтвердил Workers Free и нулевой Workers/DO usage
  2026-12-03. Free принимается как **датированное** доказательство;
  usage необходимо обновить. SQLite DO официально доступен Free —
  неизвестный entitlement endpoint не требуется. Billing Read не требуется.
- Уже PASS: product QA/CI exact approved SHA; token active, account matches,
  meteoradar absent, workers.dev subdomain exists (run выше).
- Новые live CF вызовы здесь не выполнялись. Account Analytics Read может
  отсутствовать; нельзя расширять token/scopes. GraphQL HTTP 200 с errors
  не считается успехом.
- Официальные источники подтверждают имена datasets и account settings,
  но не предоставили доказанный полный текущий SQLite quota field/unit mapping:
  https://github.com/cloudflare/cloudflare-docs/pull/7785
  https://github.com/cloudflare/cloudflare-docs/pull/24996
  https://github.com/cloudflare/cloudflare-docs/pull/6458
  https://github.com/cloudflare/cloudflare-docs/pull/35486
- Поэтому ready сейчас **только schema evidence**, всегда BLOCKED. Ограниченный
  introspection contract (аргументы/defaultValue, type refs, input fields,
  enumValues и settings type metadata)
  сохраняется в readiness.json и immutable artifact даже при BLOCKED exit.
  Запрос раскрывает 8 уровней ofType; каждый возвращённый type ref проверяется.
  Оставшийся LIST/NON_NULL без вложенного типа даёт TYPE_REF_TRUNCATED, не PASS.
  При недостающем dataset валидный sanitized contract остаётся в BLOCKED report.
  При malformed структуре сохраняется только ранее санитизированный partial
  contract; текущий повреждённый тип не публикуется. Сохраняются только выбранные
  schema fields, не descriptions, remote errors или произвольные response keys.
  Это не доказательство полного schema/settings/usage coverage. По достаточному
  результату разрешённого read-only запуска можно подготовить конкретные
  usage/settings queries без угадывания полей. Introspection не доказывает Analytics
  Read или доступность метрик; при отказе разрешения не расширять. Запросы
  usage sum.requests, DO invocations/duration/SQLite rows/storage и account
  settings ещё не реализованы; выдумывать их поля/единицы нельзя.
  Adaptive analytics не является точным billing counter; свежесть, задержка,
  accountwide coverage и completeness должны быть отражены отдельно.
- Следующий reviewed change должен проверить реальные schema + settings
  (enabled, availableFields, maxDuration, maxPageSize, notOlderThan), собрать
  Workers/DO usage за today UTC и проверить согласованный запас.
  Недоступное/неполное покрытие — BLOCKED, не ноль и не разрешение deploy.
- Затем: подключение готового consumer к immutable artifact same-run path,
  fresh account gates/collision check и полная проверка routes/domains.
  Manual-off и target workers.dev/previews read-back реализованы локально,
  но ещё не проверены live/Actions.
  Никакого npm/download/lifecycle при token-present, personalfinance config
  reads/writes, расширения прав или платных возможностей.

## Локальная проверка

`python3 -B -I -m unittest discover -s tools/deploy/tests -v`

Только service tests со synthetic fixtures. Они не заменяют независимый QA,
Actions build, live schema/usage evidence и проверку credentialed path.
Никаких publish/merge/dispatch/deploy в этой рабочей сессии.

## QA corrections R1–R3 / operational boundaries

Inventory допускает прежнюю unpaginated array форму без `result_info`.
Если metadata присутствует, поддерживается только complete single-page envelope:
`page == total_pages == 1`, `count == total_count == len(result)` (строго integer,
не boolean), уникальные непустые script IDs; optional `per_page >= max(1,count)`.
Неизвестные metadata keys/cursor forms, null/empty metadata, multiple pages,
несогласованные counts и malformed values дают UNVERIFIED. Страницы автоматически
не догружаются; неполный список не доказывает отсутствие meteoradar.
Формы result/result_info: Cloudflare API Workers Scripts List / pagination
(официальный OpenAPI источник: https://github.com/cloudflare/api-schemas).
Это offline regression fix, **не новое live доказательство**. Run 47330151152
от 2026-12-04 11:59 UTC относится к прежнему коду/ответу; его не повторяли.

Перед разрешённым manual-off и особенно после timeout/неясного результата:
1. Запустить только `mode=status` в reviewed main workflow для того же account.
2. Оба switches false — выключение уже достигнуто; POST не повторять.
3. Ошибка/отсутствующие поля — STOP, не слепой retry и не fallback на DELETE.
4. Если switches ещё включены, проверить target/account и актуальность разрешения
   перед отдельным явным manual-off; status сам не инициирует запись.

Account boundary (O2): маршруты жёстко ограничены script meteoradar в account из
существующей `CLOUDFLARE_ACCOUNT_ID`. Известное accountMatches evidence — только
датированный run выше. Оно применимо к неизменённому intended account variable;
формат ID сам по себе не доказывает identity, и status не подтверждает Free/quota.
В переданном Developer контексте нет буквального expected account ID/fingerprint,
поэтому новый hardcoded pin не выдуман и security settings не менялись.
Перед реальным manual-off Main должен сверить variable с уже закреплённым account
evidence; смена account требует отдельного review, не повторной token verification
по умолчанию. Новых token/API calls здесь не было.


## Диагностика malformed schema — 2026-12-08

База коррекции: `122f5a0c7da0246847a120bf2689168567513c9c` (PR #5 merged).
Readiness malformed report теперь включает stage (`queryType` / `__type`),
request_ordinal (1-based, root = 1), проверенное запрошенное type_name для
`__type`, HTTP status и фиксированный violation (`missing`, `null`, `wrong-shape`,
`name-mismatch`). Shape содержит только фиксированные известные ключи и метки
missing/null/JSON type для контейнера нарушения, без значений, remote keys,
raw body или exception text. Ранее санитизированный partial contract сохраняется;
незавершённый тип не добавляется. Fail-closed, 2 MB, 64 types и запросы неизменны.

Main evidence: ready `48057354073`, HTTP 200 / ANALYTICS_SCHEMA_MALFORMED /
bytes_read 313. Это размер **последнего ответа**, не сумма запросов; live причина
остаётся UNKNOWN, не доказательство auth/лимита. Нового live запуска здесь нет.
Сохранён build `48057359819`, artifact `16166490851`, product
`cb440ace1e11f20eccd4c0a838fe5e6c2141b6fe`, Node 24.22.3, manifest SHA256
`bd6ac9d26895edf8d06bbcc442340824c9496f6336f94003dd68997beaea8726`.
Пересборка/перенос artifact не выполнялись. Targeted offline regressions покрывают
root/type violations, partial preservation, SECRET redaction и last-response
bytes. Независимые QA/CI и live диагностика — следующие gates Main; не deploy PASS.

## Superseding test-release admission — 2026-12-08

The historical blocked/same-run/full-metrics requirements above are superseded
for this explicitly approved test release only. Operator Dashboard: Workers Free,
Workers today 0/100000, “No Durable Objects found”, iiakg.workers.dev, meteoradar
absent, personal-finance without active routes. Exact DO metrics remain UNKNOWN;
no numeric DO zero or telemetry is inferred. User accepts this simplified admission.
Do not run further GraphQL diagnostics. No product rebuild or product tests.

Only manual trusted-main `deploy` consumes run 48057359819 / artifact 16166490851,
successful service SHA 122f5a0c7da0246847a120bf2689168567513c9c, product
cb440ace1e11f20eccd4c0a838fe5e6c2141b6fe, Node v24.22.3, manifest
bd6ac9d26895edf8d06bbcc442340824c9496f6336f94003dd68997beaea8726.
Artifact expiry is a hard stop, not permission to rebuild. Minimal actions:read
is job-local for original-run metadata and pinned cross-run download.
Wrangler 4.170.0 is installed using the approved product dependency lock with
lifecycle scripts disabled, before the CF-secret step. No product code executes.

The existing account variable is constrained by iiakg workers.dev identity.
Target settings are rechecked directly before consumption: only explicit
missing-script 404/10007 permits first creation; unknown/existing targets block.
Exact sealed config has no routes/domains; no accountwide zone proof is claimed.
Readback requires iiakg plus workers.dev enabled and previews disabled. Failure
after mutation may mean the Worker exists: use status and, if authorized,
manual-off; do not retry deploy blindly. Manual-off preserves DO state.

This change does not dispatch, merge or deploy. New-SHA CI and independent QA
remain Main's gates, followed by browser acceptance. Only service tests run here.
