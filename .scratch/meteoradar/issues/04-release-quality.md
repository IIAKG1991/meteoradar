# 04: Независимая приёмка и подготовка выпуска

**What to build:** Проверенный SHA полного приложения и подготовленный ручной Cloudflare выпуск.
**Blocked by:** 02,03; географическая delta/independentQA.
**Status:** execution — modern release build admission prepared; final-pin/update gates pending

- [ ] UI/карта/поиск/выбор/термины согласованы; поиск фильтрует список, не карту.
- [ ] Cache isolation version+id; старые прогнозы не переносятся.
- [ ] API allowlist/version: legacy-ID и старая версия отвергаются.
- [ ] Сохранность наполненного ledger; DO identity неизменна.
- [ ] IndependentQA exactSHA и бесплатный CI; доступность/адаптивность.
- [ ] Технический справочный географический gate и защита квот закрыты; источники/лицензии/история описаны.
- [ ] SR/realzoom/account/release gates сохраняются; старый PASS не выдаётся новым.
- [ ] Только dry-run/local; без merge/deploy/cloud/расходов, разрешения отдельно на SHA.

Main владеет статусом и приёмкой. Developer сообщает фактические результаты; независимую QA не заменять авторскими тестами.

Юридический geometry gate снят пользователем2026-12-04; остальные gates сохранены.


## Superseding authority/evidence — 2026-12-08

User approved invalid weather→null preserving partial, UI modernization removing
search/N, pressure mmHg, Draft PR/QA/CI, Main autonomous squashmerge, new build and
update on existing Cloudflare Workers Free $0. Earlier dry-run-only restriction
above is superseded for Main; this Developer assignment still prohibits merge,
dispatch and live CF/deploy. No infrastructure/security/token/budget/personal-finance
changes; no GraphQL investigation; no repeated product suites.

- Product merged: `0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51`;
  verified local tree `fdf93bebd8459e2aca6836f66de926623f888f26`.
- Main supplied reviewed head `6c9ac42ea62605bbbf9ee45edfe6a6d619a55086`,
  equal tree, CI `48078585363` success, source QA PASS and accepted applicability
  of previous behavioral QA. No new independent QA claimed.
- Existing live old release: `cb440ace1e11f20eccd4c0a838fe5e6c2141b6fe`,
  deploy run `48064830044`. Old artifact is not the modern release.
- Prepared exact merged-product build; deploy fails closed pending final artifact
  pin and existing-Worker ownership evidence. Service regressions: 60 PASS.
- Remaining Main gates: independent service QA + exact-head CI → merge → manual
  build → record immutable run/artifact/digest → reviewed final-pin/update change
  with prior deployment/version and namespace evidence → QA/CI → update/readback
  → browser acceptance. See docs/meteoradar-release.md for exact next dispatch
  inputs and bounded ownership check. No new tracker created.
- New build/run/artifact/digest and current DO usage: UNKNOWN. No deploy performed.
