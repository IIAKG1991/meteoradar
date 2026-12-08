# Current release phase — final-pin UPDATE, 2026-12-08

**Pinned UPDATE implemented; independent service QA/CI and Main release gates remain.**
This section supersedes all historical create-only, unpinned, same-run, metrics
and deployment/version-ID requirements below. Existing operator authorization:
modernization and update of **meteoradar.iiakg.workers.dev**, Workers Free **$0**.
Main owns independent QA, merge, dispatch, live release and browser acceptance.
This implementation does not perform those actions or rebuild the artifact.

## Exact artifact (already built; do not rebuild)

- Build run **48082029844**, attempt **1**, completed **success**,
  workflow_dispatch on main, `.github/workflows/meteoradar-release.yml`,
  repository `IIAKG1991/meteoradar`.
- Build service SHA: `fe30569923c03a05e500a212b75a8eff9ad0b1d3`.
- Artifact **16177912470**, `meteoradar-48082029844-1`, 793286 bytes,
  non-expired when supplied by Main. Non-expiry is checked again on dispatch.
- External manifest SHA256:
  `990cfba009e092f789fc519ad8288d62aa36257da2f6b2595a04e5a50bbd839b`.
- Product SHA: `0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51`;
  product tree `fdf93bebd8459e2aca6836f66de926623f888f26`.
  Main reports reviewed/tested `6c9ac42e` tree equality, independent behavior/
  source QA and exact CI PASS. These are inherited, not repeated here.
- Manifest Node version **v24.22.3**; deploy tooling Node pinned to **24.22.3**.
  Sealed manifest, file inventory and release config must all match exactly.

The deploy job verifies original-run/attempt/repository/main/path/head and exact
artifact ID/name/size/non-expiry before download, then external manifest digest,
inventory and config **before** installing tools. It installs Wrangler **4.170.0**
from the approved product lock with `npm ci --include=dev --ignore-scripts`,
before the CF-secret step. No product build/test/bundling in deploy; the existing
consumer uses absolute local Node, `--no-bundle`, minimal environment, isolated
temporary HOME/XDG directories and suppressed CLI stdout/stderr. Only the deploy
job has actions:read for pinned cross-run evidence/download; no token/scopes or
Cloudflare permissions are changed. Expiry is a hard stop, not rebuild authority.

## Existing ownership and continuity (no historical version-ID requirement)

Confirmed public create evidence:
[run 48064830044 / job 147472061101](https://github.com/IIAKG1991/meteoradar/actions/runs/48064830044/job/147472061101),
service `febfcc3a0085d1377a70e327a70e70f804128025`,
PASS at **2026-12-08 12:57:19 UTC**, workers.dev enabled, previews disabled.
The exact account literal from that job is
`06d8e4b616c7e228907f47e9e7e723ab`; UPDATE rejects any other account before API calls.
The old consumer suppressed stdout: historical deployment/version IDs were not
saved and are **not required**. The settings API need not return migration_tag.

Immediately before UPDATE and again after the single consumer invocation:
1. GET account workers/subdomain must equal **iiakg**.
2. GET exact meteoradar/settings must contain the sealed compatibility_date,
   expected empty compatibility_flags, and exactly ASSETS, unchanged
   UPSTREAM_LIMITS and UPSTREAM_BUDGET bindings. The budget must be a
   durable_object_namespace / UpstreamBudget with nonempty namespace ID;
   foreign script/environment/dispatch bindings are rejected.
3. GET `/accounts/{account}/workers/durable_objects/namespaces?page=1&per_page=100`
   with bounded pagination (at most ten pages/1000 entries). Require complete,
   consistent page/count/total metadata and unique IDs. Match the budget namespace
   to script **meteoradar**, API field **class=UpstreamBudget**, **use_sqlite=true**.
   Unknown/partial/denied evidence blocks write; no foreign entries are logged.
   API field and page contract checked against Cloudflare's generated
   [Namespace model](https://github.com/cloudflare/cloudflare-python/blob/main/src/cloudflare/types/durable_objects/namespace.py)
   and [namespace list](https://github.com/cloudflare/cloudflare-python/blob/main/src/cloudflare/resources/durable_objects/namespaces/namespaces.py).
4. GET exact meteoradar/subdomain must show enabled=true, previews_enabled=false.
5. The namespace ID before/after must be identical. No DO object/ledger reads,
   DELETE, new resource configuration or migration changes. No create fallback.

A missing Worker or actual mismatch blocks; a missing historical version ID does
not. These are current ownership/continuity checks, not accountwide quota,
route or custom-domain proofs. Exact current DO usage remains UNKNOWN under the
operator-approved simplified admission; do not run GraphQL or widen permissions.

## Receipt and uncertain result

The credentialed CLI emits only allowlisted JSON: UTC, release run/attempt,
service/product/build identity, artifact ID, external digest, verified account/
target, before/after namespace IDs, consumer result and verified switches/status.
Raw API bodies, foreign inventory entries, CLI stderr and tokens are never printed.
An exception during/after the consumer gives **UNCONFIRMED**, exit 2, no automatic
retry; receipt fields not verified remain null/UNKNOWN. Use existing read-only
`mode=status` first and inspect the interrupted run. Status reports switches only:
it is not proof of artifact installation and does not authorize another deploy.
An authorized `manual-off` disables workers.dev/previews without deleting DO data;
it is not rollback. No automatic retry or rollback is implemented.

## Current ownership diagnosis — 2026-12-08

Main reports UPDATE run **48087291407**, job **147551217195**, failed with generic
BLOCKED and no receipt. Actual consumer execution remains **UNKNOWN**; this is
not proof of a historical version-ID or migration_tag failure. Do not retry deploy.
Artifact **16177912470** / build **48082029844** and the external manifest above
are retained unchanged; no rebuild.

New manual `mode=ownership-status` uses the Python-only status job after the
existing workflow/revision/token guards and exact UPDATE account identity guard.
It invokes the unchanged `existing_owner` predicates through a strict GET-only
endpoint allowlist: account-subdomain → settings → namespaces → switches.
It stops at the first failing current gate and emits sanitized JSON, exit 2 on
BLOCKED or 0 on PASS. No consumer, switch write, GraphQL, auth probe, DO object
read, deploy retry or permission change. Existing `status` still reads switches only.

Output includes fixed stage/reason codes; expected/actual JSON types and presence
of known fields; equality/allowlist booleans; counts capped at 1001; and only
integer pagination metadata in 0..1000. Remote values/keys, namespace IDs, foreign
entries, bodies and exception text are omitted. API errors use a fixed code;
malformed predicate inputs use OWNERSHIP_RESPONSE_MALFORMED. Prior sanitized
checks remain available. A PASS proves current ownership predicates only, not
which artifact is installed or whether the earlier consumer ran.

### Namespace GET boundary classification

Main reports ownership-status run **48092632598**, job **147570222832**:
account-subdomain and settings/bindings PASS; namespaces blocked with
API_UNAVAILABLE_OR_MALFORMED; switches unverified. HTTP 403, insufficient scopes
and an incorrect API path are **not established**.

Only the bounded namespace GET now distinguishes NAMESPACE_HTTP_ERROR (numeric
http_status), NAMESPACE_TRANSPORT_ERROR, NAMESPACE_INVALID_JSON,
NAMESPACE_RESPONSE_TOO_LARGE and NAMESPACE_INVALID_ENVELOPE. Invalid envelopes
include known-field types/presence and success_true/errors_empty booleans only.
HTTP error bodies/headers and exception strings are not read into the report.
Other API paths retain their existing handling; ownership predicates, GET
allowlist, response/page limits, guards, pins and consumer are unchanged.
This is offline diagnostic instrumentation, not evidence of the live root cause.
No deploy retry or rebuild is authorized by these codes.

Main's existing tracker is outside this checkout: record this diagnostic handoff
there, leaving live diagnosis/release UNKNOWN until separately reviewed and run.
Independent QA/new-SHA CI remain gates. No live CF, dispatch, merge or deploy was
performed while implementing this diagnostic.

Author verification: RED showed the missing diagnostic/CLI mode; GREEN passed
9 diagnostic tests and the complete 80-test offline service suite on Python
3.13.5. All 9 workflow multiline shell blocks passed `bash -n`; `git diff --check`
passed. CI's pinned Python 3.11.14 and independent QA remain unverified here.
Product tests/build were not repeated; the retained artifact was not rebuilt.

### Confirmed nullable-errors envelope correction

Main supplied the complete log for ownership-status **48095906501**, job
**147581931402**, service `7500c04bad1f7f800fd2b9319b2836677089e268`:
account-subdomain and settings/bindings/compatibility PASS; namespaces blocked by
NAMESPACE_INVALID_ENVELOPE with success=true, result array, result_info object,
and **errors present with JSON null**. This establishes an envelope mismatch,
not HTTP 403 or an authorization failure. Earlier consumer **48087291407** remains
UNKNOWN.

Official contract cross-check (2026-12-08): the
[HTTP API reference](https://developers.cloudflare.com/api/resources/durable_objects/subresources/namespaces/methods/list/)
describes errors as an array, not explicitly nullable. The generated Python
[namespace list](https://github.com/cloudflare/cloudflare-python/blob/main/src/cloudflare/resources/durable_objects/namespaces/namespaces.py)
uses [SyncV4PagePaginationArray](https://github.com/cloudflare/cloudflare-python/blob/main/src/cloudflare/pagination.py),
whose model declares result/result_info and does not enforce an errors field.
Thus this is a narrow compatibility adjustment for the observed live null, not
an assertion that the published HTTP schema explicitly guarantees nullable errors.

Only the existing bounded namespace GET accepts **explicit errors:null or []**
as no errors, still requiring success **is True**. Missing errors, wrong types
and nonempty errors remain blocked. Diagnostics use expected type array|null;
errors_empty now means either accepted no-error representation, independently
of success_true. All inventory/pagination, ownership/class/SQLite, continuity,
allowlist, size/page limits, pins and other API paths remain unchanged.

Author verification on Python **3.13.5**:
`python3 -m unittest discover -s tools/deploy/tests -p test_namespace_errors.py -v`
showed RED (10 assertion failures across 9 tests, including subtests), then GREEN
(**9 tests PASS**, including 5 new regressions). Coverage includes null success,
strict success booleans, missing/nonempty/wrong errors, malformed inventory,
pagination mismatch, owner/class/SQLite mismatch, other paths and sanitized
reports. `git diff --check` PASS. This is not independent QA or new-SHA CI.
Older suites/product/build/live CF/GraphQL were not rerun per the scoped request.
No dispatch/merge/deploy/rebuild; retained artifact, product and manifest unchanged.
Main must update the existing external tracker and own remaining QA/CI/release gates.

## Offline evidence and remaining gates

Targeted author verification: release consumer/workflow guard regressions and new
UPDATE regressions (provenance mismatches, ownership, namespace continuity,
bounded pagination, denied/partial evidence, uncertainty receipt and redaction).
Observed RED: FINAL_ARTIFACT_UNPINNED and blocked deploy; missing UPDATE behavior.
GREEN: 12 UPDATE tests + 12 affected release tests, all PASS; workflow shell
blocks pass bash -n. These are author tests, not independent QA. Product suites and unrelated
previously passing service suites were not rerun per operator no-repeat instruction.
No live CF calls, dispatch, new build, merge or deployment occurred here.

Remaining: independent Main review/QA and exact-new-SHA service CI, merge, then
separately authorized read-only `mode=ownership-status` for the current failing
gate. Keep consumer execution UNKNOWN and do not retry deploy from this report.
Any subsequent release decision and browser acceptance remain with Main. No second tracker
is created; Main's existing tracker is outside this checkout and must receive this
handoff. The release phase is updated here, not marked live-complete.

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
