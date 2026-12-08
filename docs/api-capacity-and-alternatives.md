# API: сценарная ёмкость и бесплатные альтернативы

## Решение и предел доказательств

2026-12-03 пользователь подтвердил сохранить Open-Meteo после оценки альтернатив и продолжить singleton SQLite DO. Это не обещание достаточности free для любой малой группы. Источники не меняются, ТЗ не сокращается. Фактических production измерений пользователей/PoP/cache misses/evictions нет; расчёты ниже — сценарии, не telemetry. Численные результаты независимого QA-нагрузочного отчёта в этом worktree не представлены и не выдумываются.

## Считать cold packets, не users

Код: 152 разрешённые точки =132 московские OSM relation+18 СПб+2 reference points. Это не подтверждённый официальный районный реестр. На холодный пакет2 HTTP; опубликованная source-based cost policy даёт3.4 quota calls, резервируем4. Пакет содержит сразу все модели/поля/времена; смена слоя/часа/периода не добавляет запросов.

Worker TTL1800с от fetchedAt, MAX_STALE21600с. Ключ origin+/api/v1/forecast?locationId=ID&geography=VERSION. Cache API PoP-local; coalescing Map(locationId) только внутри isolate. DO не добавляет общего погодного кеша/глобального dedupe. Browser query key=[forecast,version,location], staleTime30мин; retry/focus/reconnect/mount refetch отключены; polling нет. Смена точки debounce300мс; ручной refresh разрешён вне cooldown, но fresh Worker cache избегает upstream. IndexedDB обеспечивает fallback/cooldown, а не исключает обычный сетевой запрос при каждой загрузке. Stale6ч не означает один upstream раз в6ч: после TTL запрос пытается обновить пакет.

Обозначим C — фактические допущенные cold packets в периоде. HTTP=2C; расчётное provider usage≈3.4C; ledger reservation=4C. Пользователи одной точки/PoP могут разделять кеш, но разные точки/PoP/isolates и eviction увеличивают C. При провайдерских ошибках возможны новые cold attempts после cooldown; uncertain pending ограничивает дальнейшие attempts, но не обеспечивает доступность.

Иллюстрации для устойчивого НЕ вытесняемого кеша, активных точек D и PoP P, непрерывного спроса:
- D=1,P=1: порядка48 пакетов/сутки, ≈163.2 provider units /192 reserve units;
- D=10,P=2: порядка960 пакетов, ≈3264 /3840;
- D=152,P=1: порядка7296 пакетов, ≈24806.4 /29184 — все точки каждые30мин не укладываются в предложенный бюджет;
- произвольное число пользователей не преобразуется в D/P без наблюдений.

**48×D×P НЕ строгий cap.** TTL от момента заполнения не совпадает с фиксированными получасовыми bins; учёт границ суток, races, eviction, failures и смена версии меняют число промахов. Bin occupancy может служить приближением лишь с явно описанными предпосылками, не точной TTL-симуляцией.

Budgets300/min,2500/hour,9000/day при reserve4 допускают не более75/625/2250 новых полных резервов соответственно при доступном бюджете. Pending и completion retention могут снизить пропускную способность. 31×9000=279000 ниже300000 для периода не более31×24ч; оставшиеся21000 — номинальный запас, НЕ зарезервированный остаток для других consumers. Ограничитель не доказывает общий provider-account ceiling, не обещает отсутствие429. Ввод production telemetry/нового сервиса этим документом не выполняется.

## Официальные бесплатные альтернативы

Read-only HTML/каталоги, 2026-12-03 около13:00–13:03UTC; прогнозные массивы не скачивались. Разрешение сетки не равно доказанной точности; сравнительная accuracy не заявляется.

### ECMWF Open Data

https://www.ecmwf.int/en/forecasts/datasets/open-data — HTTP200.
Цитата: "Their use is governed by the Creative Commons CC-BY-4.0 licence and the ECMWF Terms of Use." Данные допускают коммерческое повторное использование с атрибуцией, но доставка/услуги могут иметь Service Charges. Портал сообщает500–2000 одновременных соединений, rolling archive12 запусков — это не персональная гарантированная квота/SLA.

IFS global покрывает координаты обоих городов. 00/12UTC: 0–144ч шаг3ч,150–360ч шаг6ч;06/18UTC только144ч. Не каждый цикл покрывает7дней. Параметры2t/2d,msl,10u/10v,10fg,tp/tprate дают основные ингредиенты; RH2м может потребовать расчёта из2t/2d, pressure-level r не заменяет RH2м. Apparent temperature и current900s как равноценные продукты не подтверждены. Probability products имеют свои интервалы/пороги и не являются автоматически эквивалентом >0.1мм за предыдущий час.

### DWD ICON Global

https://www.dwd.de/EN/research/weatherforecasting/num_modelling/01_num_weather_prediction_modells/icon_description.html — HTTP200: "forecast ranges being 180 h ... 00 and 12 UTC and 120 h ... 06 and 18 UTC"; hourly первые78ч, затем3ч. Глобальное покрытие Москвы/СПб;7дней требуют длинных циклов.

https://opendata.dwd.de/weather/nwp/icon/grib/00/ — HTTP200, каталоги t_2m,relhum_2m,pmsl,u_10m,v_10m,vmax_10m,tot_prec. https://opendata.dwd.de/weather/nwp/icon/grib/00/t_2m/ — прочитан только каталог: файлы до180ч,113 entries; это не проверка содержимого/полноты всех полей. README по /weather/nwp/icon/README вернул404.

https://www.dwd.de/EN/service/legal_notice/legal_notice_node.html — HTTP200: "All open spatial data and spatial data services of the DWD ... may be re-used under the Creative Commons licence conditions CC BY 4.0 providing the source is acknowledged." Только noncommercial ограничения не установлено. Численный гарантированный лимит скачиваний не установлен. Apparent temperature, эквивалент current и нужная probability требуют отдельного решения/проверки.

### NOAA GFS/GEFS

https://www.nco.ncep.noaa.gov/pmb/products/gfs/ — HTTP200: глобальные GFS продукты до384ч, в том числе0.25° hourly files.
https://www.nco.ncep.noaa.gov/pmb/products/gfs/gfs.t00z.pgrb2.0p25.f003.shtml — HTTP200: PRMSL,GUST,TMP,RH,UGRD,VGRD,APCP/PRATE с уровнями/интервалами; наличие названия не доказывает правильный near-surface уровень на всех сроках. Полная8-полевая эквивалентность не установлена.
https://www.nco.ncep.noaa.gov/pmb/products/gens/ — HTTP200: контроль+30 perturbed members,0.25° selected parameters через3ч до240ч; глобальный готовый PQPF24h. Предупреждение: "Actual Parameters may Differ from Those Listed". Почасовая probability >0.1мм не доказана; потребуется проверка/расчёт ансамбля с корректным интервалом. Голосование трёх deterministic семейств не заменяет ансамбль.

https://nomads.ncep.noaa.gov/ и https://nomads.ncep.noaa.gov/info.php — HTTP200: GRIB Filter/частичная загрузка, ссылки на условия NWS.
https://www.weather.gov/disclaimer — HTTP200: "The information on National Weather Service (NWS) Web pages are in the public domain, unless specifically noted otherwise, and may be used without charge for any lawful purpose..." Нельзя присваивать авторство/подразумевать одобрение/выдавать изменённые данные за официальный продукт; сторонние материалы могут иметь ограничения. Документация просит не повторять запрос отсутствующего файла немедленно. Персональный гарантированный throughput не установлен.

## Сохранение ТЗ и цена вычислений

Один прямой источник не сохраняет мульти-модельное ТЗ. Совместное использование ECMWF/DWD/NOAA сохраняет семейства концептуально, но требует GRIB2/BZip2, индексов, извлечения точек (включая нерегулярную сетку ICON), нормализации циклов/накоплений, дополнительных ансамблевых данных, кеширования/хранения/обновления. Ветер из компонент, RH, apparent temperature требуют явной методики; current900s нельзя молча сохранить как подпись другого продукта. Интерполяция мгновенных величин не даёт права делить3/6-часовые осадки на якобы реальные почасовые суммы.

DWD описывает около900GB полного вывода одного7-дневного прогноза. Это НЕ оценка требуемого нам поднабора. Его bandwidth/CPU/memory/storage не измерены; пригодность конвейера на существующем Workers Free с расходами$0 не доказана. Новые scheduler/storage/compute потребовали бы отдельного согласования. Бесплатность исходных данных не делает обработку бесплатной автоматически.

Дополнительный бесплатный API не выбран: равнофункциональная доказанная замена не установлена. Итог пользователя — сохранить Open-Meteo, без смены источников и сужения ТЗ. DO — защита app-бюджета, не доказательство достаточности сервиса для любой нагрузки. Production telemetry, QA/CI нового SHA и остальные release gates остаются открытыми.
