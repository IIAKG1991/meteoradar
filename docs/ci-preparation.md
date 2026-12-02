## Summary

```text
pull_request → main (opened/reopened/synchronize), включая Draft
ИЛИ workflow_dispatch + free_quota_confirmed=true
└── checkout PR head.sha / dispatch github.sha + проверка и лог SHA
└── ubuntu-24.04 / Node 24 / one job / 15 min
    ├── npm ci (existing lockfile)
    ├── format + lint + typecheck + 41 unit tests
    ├── build + Worker dry-run
    └── Chromium / 8 fixture browser tests / one worker
```

Ограниченная подготовка ticket04: только CI, не выпуск. Полная приёмка по-прежнему **blocked by ticket03**. Статусы Main не изменены.

PR trigger позволяет проверить Draft PR до merge, без bootstrap workflow в default branch. Нет push, pull_request_target, matrix, secrets, публикации, deploy или preview. contents:read; checkout не сохраняет credentials. Concurrency отменяет прежний запуск той же ref. Стандартный GitHub-hosted runner, один job, 15 минут; имя runner само по себе не гарантирует бесплатность private-repo минут. PR проверяет head.sha, не синтетический merge SHA; dispatch проверяет github.sha. Checkout SHA дополнительно сверяется через git rev-parse HEAD и выводится в лог.

**Граница публикации:** автоматический trigger подготовлен только локально. Публиковать/запускать запрещено до отдельного поручения Main после подтверждения доступной бесплатной квоты либо действующего $0 spending cap, который останавливает потребление. $0 текущих списаний не доказывает остаток или лимит. Каждое последующее synchronize/reopened может расходовать минуты; timeout/concurrency не являются финансовым лимитом. Для dispatch default false пропускает job без явного подтверждения; input — декларация оператора, не проверка биллинга. PR job не зависит от dispatch input; финансовый gate проверяется до публикации.

## Evidence

- **Before:** dispatch-only требовал workflow в default branch и не решал CI-before-merge.
  **After:** YAML разобран установленным js-yaml; локальные Node assertions проверили PR events/base, сохранённый dispatch/default false, точные выражения job condition и SHA selection, checkout ref, permissions, один job, timeout, отсутствие matrix/secrets, отключённые credentials/live и fixture-only команду. Проверка shell SHA выполнена локально; Prettier workflow и git diff --check — PASS.
- Полный suite после изменения только workflow/docs не повторялся. Ниже — результаты предыдущей локальной подготовки, не новый remote CI:
- Локально 2026-12-02: `npm ci` PASS, lockfile не изменён; audit в выводе установки — 0 vulnerabilities.
- `npm run format:check` и `npx --no-install prettier --check .github/workflows/ci.yml` — PASS.
- `npm run check` — PASS: lint/typecheck, 41/41 unit/contract/UI, build, Worker dry-run.
- `METEORADAR_LIVE=0 npm run test:e2e -- tests/e2e/weather.spec.ts --max-failures=1` — 8/8 PASS; live.spec.ts не выбран. API браузера перехватывается записанными fixtures; Worker только локальный.
- Сохранены нефатальные предупреждения окружения npm store-dir, deprecated node-domexception, install-scripts esbuild/workerd и PURE-комментарии Zod. Политики установки не менялись.
- actionlint отсутствует; выполнены YAML parse/assertions, но это не полная проверка GitHub Actions schema/runtime. GitHub Actions checkout/setup-node и установка Chromium с OS dependencies на чистом hosted runner локально не исполнялись; browser tests использовали уже установленный Chromium.

## Merge Danger

**Door:** two-way

Удаление workflow отменяет будущую возможность запуска; уже израсходованные минуты не возвращаются.

**Blast Radius:** CI

Оставшиеся gates: отдельное поручение Main на публикацию после подтверждения бесплатной квоты или останавливающего $0 spending cap; независимая QA изменения CI и успешный remote CI на точном опубликованном SHA. Ограничение workflow_dispatch (наличие в default branch) сохраняется для ручного запуска; PR trigger снимает цикл CI-before-merge. Ни публикация, ни успешный CI не разрешают merge/deploy. GitHub Actions runtime выражений и биллинг локальными assertions не проверены.

Ticket03 (официальная география), защита публичной квоты, release/performance-проверки и отдельные разрешения merge/deploy остаются открыты. Cloudflare, personal-finance, география и Main tracker не изменялись. Публикация/remote CI/merge/deploy на этом этапе не выполнялись.
