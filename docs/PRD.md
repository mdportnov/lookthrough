# Lookthrough — PRD v1

> Статус: финальная версия после ревью черновика (`docs/PRD-draft.md` оставлен как есть). Дата: 2026-12-10.
> Язык документа — русский, идентификаторы кода — английские. UI и README проекта — на английском.
> Приватность: в репозитории нет и не должно появляться адреса кошелька Майка, ключей, chat id и реальных балансов. Демо-портфель синтетический (см. §10).

## 0. Коротко

Lookthrough — open-source, self-hosted инструмент для человека, который держит стейблы в DeFi как кредитор. Он собирает позиции кошелька в один граф зависимостей (vault → рынки → залог → чем обеспечен залог → оракул → куратор), показывает сквозную экспозицию по всему портфелю, лестницу выхода под размер конкретной позиции и даёт «потянуть» за любой узел графа, чтобы увидеть, как убыток дойдёт до денег пользователя. Каждое число раскрывается до первоисточника.

Главные решения ревью:

1. Ниша «никто не показывает кредитору, что внутри пула» закрыта: DefiLlama выпустил страницу Risk для каждого пула (look-through по залогам, оценка плохого долга с ползунком, экспозиция на оракул). Позиционирование сдвинуто с «первый look-through» на «look-through всего портфеля, локально, воспроизводимо и во времени».
2. Движок — на TypeScript, а не на Python. Чистое ядро (`@lookthrough/core`) исполняется и в Node, и в браузере, поэтому стресс-ползунок считается мгновенно, а публичное демо — статический сайт без бэкенда и RPC-бюджета.
3. A3 (ожидаемый убыток из «базовых частот») и Монте-Карло убраны из плана: вместо выдуманной вероятности показываем порог безубыточности. A2 в первой версии — агрегатный, с явными границами «от и до».
4. В черновике пропущена самая трудная часть — реестр активов (чем обеспечен залог). Без него случай xUSD не ловится в принципе. Реестр добавлен как отдельная сущность и главная точка вклада сообщества.
5. Фаза 1 сужена: 3 адаптера, 1 сеть в коде + вторая в конфиге, 4 экрана. Публичный запуск — после фазы 2 (повтор инцидента xUSD), а не после фазы 1.

## 1. Оценка черновика

### 1.1. Что в черновике верно и сохранено

- Три вопроса кредитора (от чего зависят деньги, смогу ли выйти, что меняется) — правильный каркас продукта.
- Принципы «числа считает код», «у каждой цифры есть чек», «механика вместо буквы», read-only, local-first.
- Граф как ядро модели и контракт engine↔web через схему и фикстуры.
- Визуальный язык: редакционный финансовый терминал, без неона, градиентов и стекла.

### 1.2. Что изменено и почему

| # | В черновике | В финальной версии | Причина |
|---|---|---|---|
| 1 | «Ниша свободна, look-through никто не делает» | Ниша сужена до портфельного, локального, исторического look-through | DefiLlama Risk (страницы `/yields/pool/{id}/risk`) уже показывает по каждому vault залоги, рынки, оценку плохого долга с ползунком падения цены, «drainable»-экспозицию на оракул, таймлоки выхода. Проверено на живой странице. См. §3 |
| 2 | Python-движок + TS-фронт | Монорепозиторий на TypeScript | §5.3. Ядро в браузере = мгновенный стресс и статическое демо; одна схема (zod) вместо пары Pydantic↔TS; viem даёт типизированные ABI, multicall и чтение на историческом блоке |
| 3 | A1: `N_eff` по эмитентам, оракулам, кураторам | `N_eff` только по разбивающим осям; по зависимостям — «долларов под риском» без суммы до 100% | Рёбра бывают двух природ. Аллокация делит доллары (сумма долей ≤ 1). Зависимость не делит: депозит USDT в рынок под залог sUSDS зависит на 100% и от Tether, и от Sky. HHI по пересекающимся множествам не определён, пример «N_eff по эмитентам = 2.3» из черновика некорректен |
| 4 | A2: ликвидации через кривую проскальзывания DEX | A2 v1 агрегатный, с параметром `liquidationEfficiency` и диапазоном low/high; глубина DEX — фаза 3 | Данные по заёмщикам рынка: REST Morpho отдаёт только агрегаты рынка (`/state`, `/state/history` с `total_collateral_assets`), списка позиций рынка в REST нет (проверено, 404), GraphQL `marketPositions` выключается 31.01.2027. Восстановление заёмщиков из логов упирается в лимит бесплатного Alchemy (10 блоков на `eth_getLogs`). Для Aave пул общий: без индекса всех пользователей залог к конкретному займу не привязать |
| 5 | A2 считает главным шоком падение цены | Тип оракула — параметр первого класса: `oracleFollows` | В случае xUSD цена на рынке упала на 77%, а многие рынки держали фиксированную цену, ликвидаций не было вовсе. Для кредитора «актив упал, оракул не заметил» важнее и чаще, чем «актив упал, ликвидаторы не успели» |
| 6 | Нет модели обеспечения залога | Реестр активов `registry/assets.yaml` + ребро `backed_by` + узел `opaque` | Косвенная экспозиция (deUSD через заём Stream) живёт вне контрактов рынка. Её нельзя прочитать одним `eth_call`, её можно только курировать и честно помечать «обеспечение неизвестно» |
| 7 | A3: `EL = λ × LGD`, фронтир, «доминируемые позиции», Монте-Карло, VaR | Порог безубыточности `p* = (APY − APY_ref) / LGD`; EL, фронтир и Монте-Карло исключены | Частоты по классам из списка взломов — крошечные выборки с ошибкой выжившего; корреляции для Монте-Карло пришлось бы выдумать. «Доминируемая позиция» — уже совет, что противоречит принципу 6. Порог безубыточности детерминирован и честен |
| 8 | Узлы `bridge`, сети Ethereum + Base, 6 адаптеров в MVP | Фаза 1: Aave v3, Morpho (vault V1/V2 + рынки), generic ERC-4626 и ERC-20; Maple, Fluid, Lido — фаза 2; `bridge` убран | Один разработчик с агентами. Maple, Fluid и Lido в Sentinel уже разобраны, перенос дешёвый, но каждый адаптер — отдельный контрактный тест и отдельная модель выхода |
| 9 | sigma.js / cosmograph, visx | Собственный SVG: `d3-sankey` для раскладки + `motion` | Граф портфеля — десятки узлов. WebGL-движки избыточны и мешают редакционной типографике |
| 10 | SQLite + опциональный Postgres, APScheduler, Apprise | `node:sqlite` (встроен в Node 22), планировщик — фаза 2, уведомления — фаза 2 простыми вебхуками | Postgres не нужен локальному инструменту. Нативные сборки (`better-sqlite3`) требуют разрешения install-скриптов, которое на машине Майка закрыто |
| 11 | A6: Bayesian online change-point | Робастный z-score (медиана/MAD) + CUSUM, фаза 3 | На старте нет истории; BOCPD не окупает сложность |
| 12 | A7 (pending-действия кураторов) в фазе 3 | Фаза 2 | Дёшево (поля `pending` уже есть в ответе Morpho, Sentinel их читает) и даёт то, чего нет у снимка «на сейчас»: граф, каким он станет через N дней |
| 13 | A9 (повтор) в фазе 3 | Фаза 2, один инцидент, заранее собранный статический набор данных | Это главный «вау» и главный аргумент доверия; без него публичный запуск слаб |
| 14 | Метрика «Майк выключает Sentinel» в MVP | После фазы 2 | В фазе 1 нет уведомлений; Sentinel продолжает работать параллельно |
| 15 | «~$285M связанного долга» как масштаб потерь | Уточнено: $285M — оценка экспозиции, реализованный плохой долг по публичным разборам на порядок меньше | Точность формулировки: проект про честные числа. Все цифры повтора сверяются с первоисточником перед публикацией |
| 16 | «Хостед-версия с вводом любого адреса» как открытый вопрос | Нет в v1; статическое демо + self-host | §5.4 |

### 1.3. Чего не хватало

- Модели уверенности: у числа должен быть признак `exact / estimate / bound / unknown`, а у стресса — список `notModelled`. Без этого инструмент молча врёт там, где данных нет (Aave, непрозрачные активы).
- Обработки циклов в формуле A1: сумма по путям на графе с петлёй расходится.
- Связки A2 и A4: до реализации плохого долга вышедшие первыми выходят по номиналу, убыток ложится на оставшихся. «Убыток, если выйдешь последним» — отдельное число (фаза 2).
- Проверки приватности в CI: репозиторий публичный, источник — приватный монитор.
- Порядка работ, при котором два агента действительно не зависят друг от друга: контракт должен существовать в виде кода до их старта (§11, этап 0).

## 2. Проблема и пользователи

Кредитор в DeFi видит название продукта («USDC vault») и APY. Что стоит за ним — какие рынки, под какой залог, чем обеспечен сам залог, кто может поменять состав и сколько можно вывести прямо сейчас, — разнесено по десятку интерфейсов. Трекеры (DeBank, Zerion, Rotki) отвечают на вопрос «сколько у меня денег». Мониторы health factor обслуживают заёмщика. Страница Risk у DefiLlama отвечает на вопрос «что внутри этого пула» по одному пулу за раз.

Мотивирующий случай — Stream Finance, ноябрь 2025. Внешний управляющий потерял около $93M, xUSD упал примерно на 77%, аналитики насчитали около $285M связанной экспозиции у кураторов на Euler, Silo, Morpho и в сети Sonic, не считая косвенной через производные стейблы. Часть рынков держала фиксированную цену xUSD, поэтому ликвидаций не было. Депозитор vault с нейтральным названием узнал о своей экспозиции из новостей.

**Основной пользователь:** самостоятельный держатель $5k–$500k в стейбл-доходности, технически грамотный, готов выполнить `pnpm install && pnpm dev` или открыть демо. Майк — первый пользователь.

**Вторичные:** небольшие казначейства, кураторы (смотрят свою конструкцию глазами депозитора), исследователи инцидентов.

**Не пользователи:** трейдеры с плечом, LP концентрированной ликвидности, налоговый учёт.

## 3. Конкурентная карта

| Класс | Примеры | Что делают | Чего не делают |
|---|---|---|---|
| Look-through по пулу | **DefiLlama Risk** (страница пула и страница токена) | Залоги и рынки vault, оценка плохого долга с ползунком, экспозиция на оракул и его мультисиг, таймлок выхода, аудиты | Один пул за раз, нет портфеля и пересечений между позициями; нет лестницы выхода под размер позиции; нет истории изменений; методика и код расчёта не опубликованы; нет вложенного обеспечения залога |
| Трекеры | DeBank, Zerion, Zapper, Rotki (OSS, AGPL) | Балансы, история, P&L | Не смотрят внутрь пула |
| Рейтинги | Credora (через RedStone), Exponential.fi, Webacy, Philidor (MCP-сервер, оценка 0–10), S&P vault assessments | Буква или балл на vault | Закрытая или балльная методика, не про позицию пользователя, без механики |
| Модули для профессионалов | Tenderly Morpho module, Block Analitica, Sentora, Elliptic, Hypernative | Аллокации, роли, таймлоки, мониторинг угроз | Платные B2B-продукты |
| Риск-провайдеры DAO | Gauntlet, Chaos Labs, LlamaRisk | Параметры риска протоколов | Проприетарно, не для депозитора |
| Мониторы ликвидаций | DeFi Saver и аналоги | Health factor заёмщика | Кредитор вне фокуса |
| OSS-прототипы | riskdep (хакатон EPFL), Panorama (хакатон), Consensys inspect-data, Dune-дашборды Morpho | Граф зависимостей контракта, реестр аудитов и админ-ключей | Не продукты; не про портфель |

**Где остаётся место.** Четыре вещи, которых нет ни у кого из перечисленных в связке:

1. **Портфель целиком.** Одна и та же зависимость (эмитент, оракул, куратор, залог) приходит через несколько позиций. Сумма по портфелю — то, что не видно ни на одной странице пула.
2. **Под размер позиции и во времени.** Лестница выхода для конкретной суммы, история снимков, «что изменилось со вчера», будущий граф по pending-действиям куратора.
3. **Локально и воспроизводимо.** Адрес не уходит третьей стороне; каждое число раскрывается до вызова контракта или URL; формулы и реестр открыты, расчёт можно повторить.
4. **Повтор инцидентов** на архивных данных с заранее зафиксированными правилами.

Проект не соревнуется с DefiLlama в покрытии пулов. Если какой-то узел удобно сверить со страницей DefiLlama Risk, UI даёт на неё ссылку.

**Риск позиционирования.** DefiLlama может добавить портфельный вид. Защита — локальность, открытая методика, повтор инцидентов и реестр обеспечения; покрытием и трафиком с ними соревноваться бессмысленно.

## 4. Принципы

1. **Факты детерминированы.** Числа считает код. LLM в продукте нет; позже он может объяснять готовые факты, но не порождать числа.
2. **У каждой цифры есть чек.** Любое показанное число ссылается на `Fact` с источником: сеть, блок, контракт, селектор, либо URL и путь в JSON, либо запись реестра, либо формула и её входы.
3. **Механика вместо буквы.** Цепочка «шок → плохой долг рынка → убыток vault → твоя доля».
4. **Честная неопределённость.** Число несёт `confidence`. Стресс возвращает диапазон и список того, что не смоделировано. Вероятности событий не выдумываются.
5. **Read-only и local-first.** Только адреса. Никаких ключей и подписей. Никакой телеметрии.
6. **Не совет.** Инструмент показывает зависимости и сценарии и не говорит, куда переложить деньги.
7. **Неизвестное видно.** Актив без записи в реестре — красный узел `opaque` на карте, а не молчаливый пропуск.

## 5. Решения по открытым вопросам

### 5.1. Имя — Lookthrough (оставить)

«Look-through approach» — устоявшийся термин регулирования фондов: смотреть сквозь обёртку на базовые активы. Имя точно описывает продукт и понятно аудитории. npm-имена `lookthrough` и `@lookthrough/*` свободны. На GitHub есть несколько мелких репозиториев с таким названием (самый заметный — заставка для macOS, 54 звезды; есть R-пакет про look-through экспозицию фондов), доминирующего владельца нет. Домен и организацию на GitHub Майк проверяет и занимает сам (§17).

### 5.2. Лицензия — Apache-2.0 для кода, CC BY 4.0 для реестра и наборов данных инцидентов

Цель проекта — распространение методики и внешние адаптеры. Адаптеры и записи реестра охотнее всего пришлют сотрудники протоколов и кураторов, а во многих компаниях AGPL-код запрещён к использованию и вкладу. Закрытый форк чужой компанией репутации автора не вредит. Apache-2.0 предпочтительнее MIT из-за патентной оговорки. Все зависимости стека (viem, zod, hono, d3) совместимы.

Оговорка: если Майк планирует платную хостед-версию, решение меняется на AGPL-3.0, и принять его нужно до первого внешнего PR (§17).

### 5.3. Движок — TypeScript, один язык

- Чистое ядро без ввода-вывода исполняется в браузере: стресс-ползунок без сетевого запроса, статическое демо без сервера, а в перспективе режим «вставь адрес, всё считается в твоём браузере на твоём RPC».
- Один источник истины для контракта: zod-схемы в `packages/schema`, типы выводятся, JSON Schema экспортируется для внешних потребителей.
- viem: типизированные ABI, multicall, параметр `blockNumber` для чтения на историческом блоке (повтор).
- Аудитория контрибьюторов DeFi пишет в основном на TypeScript.
- Цена: теряем готовый Python-код Sentinel. Он мал (§5.5). Численных задач, где нужен numpy, в плане после исключения Монте-Карло не осталось.

Окружение: Node 22 и pnpm через mise; lockfile обязателен; версии фиксируются точно (`save-exact`). Правила под cooldown: никаких обходов `minimumReleaseAge`; `hono` берётся из ветки 4.x (мажор 5.0.0 вышел 08.12.2026); TypeScript, Vite, React, Vitest — те версии, которые разрешает cooldown на день этапа 0, без ручного поднятия. Зависимостей с нативной сборкой и install-скриптами нет: хранилище — встроенный `node:sqlite`. Контейнеры (если понадобятся для self-host) — только OrbStack, в документации Docker Desktop не упоминается; для фазы 1 контейнер не нужен вовсе.

### 5.4. Хостинг — статическое демо + self-host; хостед-ввода адреса нет

- Демо: статическая сборка `apps/web` с фикстурами и ядром в браузере. Хостится где угодно (GitHub Pages, Cloudflare Pages, Vercel), стоит ноль, не требует RPC.
- Реальные адреса: только локальный запуск. Это и есть позиционирование («адрес не покидает машину»), и защита от RPC-счёта, злоупотреблений и юридической двусмысленности «сервис оценил мой портфель».
- На будущее (после фазы 3, как исследование): режим полностью в браузере с RPC пользователя.

### 5.5. Sentinel — переносим знание, а не код

Полезная часть Sentinel невелика: `risk.py` (≈270 строк чтений по протоколам), `accrual.py` (≈90 строк разделения начислений и вводов), пороги из `watch.py`, тест-кейсы `test_watch.py` и `test_report.py`. Остальное — Telegram, MCP-обёртка, форматирование отчётов — в новый проект не идёт.

Переносим:

- знание о чтениях: селекторы Aave data provider, маршруты Morpho REST `v0` (`/vaults-v2/{chain}:{addr}/allocations`, `/withdrawal-options`, `/blue/markets/{chain}:{id}`, `/state`), поля `pending` у капов и адаптеров;
- правило двух независимых источников для пега (Chainlink и агрегат DEX);
- идею цены доли как независимого сигнала списания убытка;
- пороги как пресеты правил (фаза 2);
- кейсы тестов как золотые примеры.

Не переносим: `config.json`, `.env`, `snapshots.db`, любые адреса кошелька и балансы. Агенты реализации не открывают каталог Sentinel вообще: всё нужное из него описано в этом документе.

Sentinel продолжает работать параллельно до конца фазы 2.

## 6. Модель: граф риска

### 6.1. Узлы

`wallet`, `position`, `venue` (vault или пул), `market` (изолированный рынок), `asset`, `issuer`, `oracle`, `curator`, `protocol`, `chain`, `opaque` (обеспечение неизвестно или вне сети).

### 6.2. Рёбра двух природ

**Аллокация (`mode: "allocation"`)** делит доллары родителя; сумма долей исходящих аллокаций одного вида ≤ 1, остаток — `idle`.

- `holds`: wallet → position
- `deposits_into`: position → venue
- `allocates_to`: venue → market, venue → venue
- `backed_by`: asset → asset или asset → opaque (доли из реестра)

**Зависимость (`mode: "dependency"`)** не делит: все доллары родителя зависят от потомка.

- `denominated_in`: venue или market → asset
- `collateralized_by`: market → asset (атрибут `lltv`)
- `priced_by`: market → oracle (атрибут `oracleKind`)
- `issued_by`: asset → issuer
- `curated_by`: venue → curator
- `runs_on`: venue или market → protocol
- `lives_on`: venue → chain

Аллокационный подграф в норме ацикличен. Обратные рёбра (петли вида «актив A обеспечен B, B обеспечен A») движок помечает `backEdge: true`, не обходит повторно и поднимает флаг `loop` на участвующих узлах.

### 6.3. Реестр

`registry/assets.yaml`: для актива — тип (`fiat-stable`, `crypto-stable`, `synthetic`, `lst`, `wrapped`, `vault-share`, `rwa`), эмитент, состав обеспечения с долями и ссылкой на источник, дата проверки. `registry/oracles.yaml`: адрес → тип (`market`, `nav`, `fixed`, `composite`) и поставщик. `registry/curators.yaml`: адрес → имя.

Актив без записи получает единственное ребро `backed_by → opaque` с долей 1 и флаг `unknown-backing`. Запись с устаревшей проверкой (старше 90 дней) получает флаг `stale-registry`. Реестр — данные под CC BY, правятся PR-ами, каждая запись обязана иметь ссылку на первоисточник.

## 7. Алгоритмы

Обозначения: фаза указана в скобках. Всё, что не помечено фазой 1, в первый этап не входит.

### A1. Сквозная экспозиция (фаза 1)

Доллары портфеля распространяются от `wallet` вниз. По аллокационному ребру проходит `usd(parent) × share`. По ребру зависимости проходит `usd(parent)` целиком. Обход — в топологическом порядке аллокационного подграфа без обратных рёбер; `backed_by` раскрывается на глубину до 4.

Оси двух видов:

- **Разбивающие** (`protocol`, `venue`, `denomination`, `chain`): строки суммируются в 100% портфеля. Для них считается `HHI = Σ sᵢ²` и `N_eff = 1 / HHI`.
- **Пересекающиеся** (`collateral`, `issuer`, `oracle`, `curator`): строка — «долларов портфеля зависит от узла». Суммы могут превышать 100%. Считается только `top1Share` и число узлов; `N_eff` не выводится.

Для каждой строки сохраняются три крупнейших пути (для подсветки на карте).

Особый случай Aave: пул общий, залог не привязан к конкретному активу займа. Экспозиция на залоги показывается как состав залоговой базы резерва с `confidence: "estimate"` и пометкой «pro-rata, пул общий».

### A2. Стресс: перенос убытка (фаза 1 — агрегатный, один или несколько шоков)

Виды шоков — в §9.4. Передаточные функции:

**Изолированный рынок** с займом `B`, предложением `S`, порогом `L` (LLTV), залогом `c`.

- Стоимость залога до шока `V`: при профиле `market-average` — фактическая (`total_collateral_assets × price`), при `at-lltv` — `B / L` (все заёмщики на пороге; верхняя граница).
- Падение цены залога на `x` при живом оракуле (`oracleFollows: true`): `proceeds = V·(1−x)·η`, где `η = liquidationEfficiency` (по умолчанию 0.9); `badDebt = max(0, B − proceeds)`.
- Падение при неподвижном оракуле (`oracleFollows: false`): ликвидаций нет, `badDebt = max(0, B − V·(1−x))`; верхняя граница — всё предложение рынка `S` (на завышенный залог можно занять остаток ликвидности).
- Доля убытка кредиторов рынка: `lossShare = min(1, badDebt / S)`.
- Диапазон: `v` — профиль `market-average`, если данные есть, иначе `at-lltv`; `high` — `at-lltv` (или `S` при неподвижном оракуле); `low` — `market-average` при `η = 1`.

**Vault:** `loss = Σ allocation_m × lossShare_m`, `lossShare_vault = loss / TVL`. Позиция теряет `valueUsd × lossShare_vault` (социализация pro-rata).

**Актив номинала** (`asset_default` на USDC, USDT): прямая переоценка всех позиций, номинированных в активе: `loss = valueUsd × (1 − recovery)`. Для рынков, где этот актив залог, — как падение цены на `1 − recovery`; `oracleFollows` берётся из типа оракула (`market` → true, `fixed` и `nav` → false).

**Обеспечение** (`backed_by`): шок на A переносится на B с долей `s`: `drop(B) = s × drop(A)`; по обратным рёбрам не переносится.

**Кредитный пул** (фаза 2, Maple): `loss = defaultShare × (1 − recovery)`.

**LST** (фаза 2, Lido): прямая переоценка.

**Отказ площадки** (`venue_failure`): `loss = usd × lossPct` для всего, что проходит через узел.

**Не моделируется в фазе 1** и возвращается в `notModelled`: шок залога для Aave (нужен индекс пользователей), глубина DEX, каскад ликвидаций между рынками, преимущество вышедших первыми.

Результат — убыток по позициям и портфелю с диапазоном, трасса распространения по шагам (для анимации волны) и эхо допущений.

Фаза 3: распределение заёмщиков по рынкам, где у пользователя больше заданной суммы (источник — индексатор логов или платный RPC), кривая проскальзывания из котировок агрегатора (публичный API KyberSwap отвечает без ключа; лимиты надо уточнять).

### A3. Порог безубыточности (фаза 2; заменяет EL и фронтир)

Для позиции с доходностью `APY`, базовой ставкой `APY_ref` (настраивается; по умолчанию — Aave USDC той же сети) и убытком `LGD` из выбранного сценария A2: `p* = (APY − APY_ref) / LGD`. Читается так: «надбавка окупает такой сценарий, если он случается реже, чем раз в `1/p*` лет». Вероятность события инструмент не оценивает.

### A4. Модель выхода (фаза 1 — лестница; bank-run — фаза 3)

Лестница по горизонтам `now / 24h / 7d / 30d`: сколько из позиции выводимо и каким механизмом. Фаза 1: свободная ликвидность Aave (остаток актива на aToken, флаги paused/frozen), Morpho (`idle + liquidity adapter` из `/withdrawal-options`, для V1 — ликвидность рынков очереди вывода), ERC-4626 (`maxWithdraw`). Ключевое производное число — `positionToFree = valueUsd / poolFreeUsd`. Фаза 2: очередь Maple, лимиты расширения Fluid, очередь Lido и выход через DEX.

Фаза 2: «убыток, если выйдешь последним» — `badDebt / (TVL − выведенное до реализации)`. Фаза 3: симуляция набега по списку держателей.

### A5. Отток (фаза 3)

Сначала дешёвый прокси без идентификации держателей: чистый поток `totalAssets` и свободной ликвидности между снимками. Радар китов по событиям — только после появления индексатора.

### A6. Детекция изменений (фаза 3)

Робастный z-score (медиана и MAD по скользящему окну) и CUSUM по рядам: утилизация, цена доли, свободная ликвидность, TVL. История досыпается из `/state/history` Morpho и архивных чтений.

### A7. Будущий граф (фаза 2)

Pending-действия Morpho V2 (изменения капов, удаление адаптеров, новые рынки) применяются к графу: «через N дней экспозиция к Z станет $X». Отображается как diff двух графов.

### A8. Реализованная доходность (фаза 2)

Цена доли на блоке 30 дней назад (одно архивное чтение) → реализованный APY; сравнение с заявленным и разбиение заявленного на базу и награды (DefiLlama yields).

### A9. Повтор инцидента (фаза 2 — один инцидент)

Скрипт один раз собирает архивными чтениями ряд снимков вокруг инцидента в статический набор данных (`datasets/incidents/<id>/`). Движок прогоняется по нему теми же правилами, что и на живых данных; правила фиксируются коммитом до сборки набора, чтобы исключить подгонку задним числом. Первый кандидат — vault на Morpho, затронутый xUSD (по публичному разбору Entropy, у Morpho около $0.7M плохого долга в vault MEV Capital; сеть и адреса уточняются по первоисточникам при сборке). Адаптер Morpho не зависит от сети, поэтому повтор не требует расширять основной охват сетей.

## 8. Экраны

Фаза 1:

1. **Overview** — строка состояния, итог, выводимо сейчас, взвешенный заявленный APY, три крупнейшие зависимости, предупреждения источников.
2. **Exposure Map** — sankey: wallet → позиции → площадки → рынки → залог → обеспечение. Толщина — доллары, цвет — флаги. Переключатель оси; hover подсвечивает пути; клик открывает панель узла. Обратные рёбра рисуются отдельными дугами поверх, узлы `opaque` — заштрихованы.
3. **Stress Lab** — та же карта, пресеты и ползунки шоков; убыток идёт волной по шагам трассы; справа счётчик с диапазоном, список допущений и блок «не смоделировано».
4. **Position** — лестница выхода, состав, цена доли, pending (если пришли в данных), источники.

Сквозной элемент — **Provenance popover**: клик по любому числу показывает `Fact` (источник, блок, время, уверенность) и ссылку на эксплорер или URL.

Фаза 2: Replay (повтор инцидента), Changes (diff снимков и будущий граф), настройки правил. Фаза 3: Timeline (ряды и события).

Визуальный язык: плотная редакционная типографика, hairline-разделители, табличные моноширинные цифры, один акцентный цвет опасности, светлая и тёмная темы. Без градиентов, стекла, неона, цветных чипов.

## 9. Контракт реализации фазы 1

Этот раздел — источник истины для двух агентов. Расхождение кода с ним считается ошибкой кода. Изменение контракта — только через запись в `docs/contract-changes.md` и решение оркестратора; агент не меняет `packages/schema` и `fixtures/demo` сам.

### 9.1. Раскладка репозитория

```
lookthrough/
├── package.json               # private, scripts (см. §12)
├── pnpm-workspace.yaml        # packages/*, apps/*
├── tsconfig.base.json         # strict, noUncheckedIndexedAccess
├── biome.json
├── .mise.toml                 # node 22
├── LICENSE                    # Apache-2.0
├── README.md
├── packages/
│   ├── schema/                # @lookthrough/schema   — этап 0, заморожен
│   │   └── src/{primitives,provenance,graph,position,exposure,snapshot,stress,api,index}.ts
│   ├── core/                  # @lookthrough/core     — engine-агент; без I/O, без node:*
│   │   └── src/{graph,exposure,exit,stress,index}.ts
│   └── adapters/              # @lookthrough/adapters — engine-агент
│       └── src/{types,rpc,http,aave-v3,morpho,erc4626,erc20,registry,index}.ts
├── apps/
│   ├── server/                # @lookthrough/server   — engine-агент
│   │   └── src/{cli,collect,store,api,config}.ts
│   └── web/                   # @lookthrough/web      — web-агент
│       └── src/{app,routes,components,viz,data,styles}/
├── registry/                  # engine-агент (формат задан в §6.3)
│   ├── assets.yaml
│   ├── oracles.yaml
│   └── curators.yaml
├── fixtures/
│   ├── demo/                  # этап 0, заморожен
│   │   ├── inputs.json        # сырые входы демо (то, что вернули бы адаптеры)
│   │   ├── snapshot.json      # Snapshot
│   │   ├── presets.json       # StressPreset[]
│   │   └── stress/<presetId>.json   # StressResult
│   ├── recorded/              # engine-агент: записанные ответы RPC/HTTP для контрактных тестов
│   └── allowlist-addresses.txt
├── scripts/
│   ├── check-privacy.mjs
│   └── fixtures-check.mjs
└── docs/{PRD.md,PRD-draft.md,contract-changes.md}
```

Границы владения:

| Путь | Владелец | Второй агент |
|---|---|---|
| `packages/schema/**`, `fixtures/demo/**`, корневые конфиги | этап 0 (оркестратор) | только чтение |
| `packages/core/**`, `packages/adapters/**`, `apps/server/**`, `registry/**`, `fixtures/recorded/**`, `scripts/fixtures-check.mjs` | engine-агент | не трогает |
| `apps/web/**` | web-агент | не трогает |

Web-агент в фазе 1 не импортирует `@lookthrough/core` и `@lookthrough/adapters` — только `@lookthrough/schema`.

### 9.2. Примитивы и provenance

```ts
type Address  = string;            // /^0x[0-9a-f]{40}$/ — всегда lowercase
type ChainId  = 1 | 8453;
type IsoTime  = string;            // UTC, ISO-8601 с Z
type NodeId   = string;            // см. формат ниже
type EdgeId   = string;            // `${kind}:${from}>${to}`
type FactId   = string;            // стабильный в пределах снимка, напр. "pos:aave-usdc.valueUsd"
type Confidence = "exact" | "estimate" | "bound" | "unknown";

/** Любое показываемое число. v=null означает «нет данных», f всегда задан. */
type Num = { v: number | null; f: FactId };

/** Число с диапазоном (стресс). low ≤ v ≤ high. */
type Range = { v: number; low: number; high: number };

type Source =
  | { kind: "rpc"; chainId: ChainId; block: number; to: Address; fn: string; selector: string; args?: string[] }
  | { kind: "http"; url: string; jsonPath?: string; fetchedAt: IsoTime }
  | { kind: "registry"; file: string; key: string; reviewedAt: string }   // YYYY-MM-DD
  | { kind: "derived"; formula: string; inputs: FactId[] }
  | { kind: "assumption"; name: string; note: string }
  | { kind: "fixture"; note: string };

type Fact = {
  id: FactId;
  value: number | string | boolean | null;
  unit: "usd" | "ratio" | "token" | "seconds" | "count" | "bool" | "text";
  asOf: IsoTime;
  confidence: Confidence;
  source: Source;
};
```

Формат `NodeId`:

| Тип | Формат | Пример |
|---|---|---|
| wallet | `wallet:{label}` | `wallet:demo` |
| position | `position:{slug}` | `position:aave-usdc` |
| venue | `venue:{chainId}:{address}` | `venue:1:0xbeef…64cb` |
| market | `market:{chainId}:{idOrAddress}` | `market:1:0x…` |
| asset | `asset:{chainId}:{address}` | `asset:1:0xa0b8…eb48` |
| oracle | `oracle:{chainId}:{address}` | |
| issuer, curator, protocol | `{type}:{slug}` | `issuer:circle`, `protocol:morpho` |
| chain | `chain:{chainId}` | `chain:1` |
| opaque | `opaque:{slug}` | `opaque:offchain-fund-demo` |

В `NodeId` типа `wallet` адрес не входит: в снимке адрес кошелька хранится только в `Snapshot.wallets[].address`, и для демо это заведомо синтетическое значение.

### 9.3. Граф, позиции, экспозиция, снимок

```ts
type NodeType = "wallet" | "position" | "venue" | "market" | "asset" | "issuer"
              | "oracle" | "curator" | "protocol" | "chain" | "opaque";

type Flag = "loop" | "unknown-backing" | "stale-registry" | "fixed-oracle" | "nav-oracle"
          | "paused" | "frozen" | "pending-change" | "source-error" | "pooled-estimate";

type GraphNode = {
  id: NodeId;
  type: NodeType;
  label: string;
  chainId?: ChainId;
  address?: Address;
  symbol?: string;
  usd: Num;                 // долларов портфеля, проходящих через узел (look-through)
  depth: number;            // колонка sankey: wallet=0, position=1, venue=2, market=3, asset=4, backing=5+
  flags: Flag[];
  attrs: {                  // все поля опциональны, набор зависит от type
    protocol?: string;          // venue, market, position: "aave-v3" | "morpho" | "erc4626" | "erc20"
    assetKind?: "fiat-stable" | "crypto-stable" | "synthetic" | "lst" | "wrapped" | "vault-share" | "rwa" | "other";
    oracleKind?: "market" | "nav" | "fixed" | "composite" | "unknown";
    tvlUsd?: Num;               // venue
    supplyUsd?: Num;            // market
    borrowUsd?: Num;            // market
    collateralUsd?: Num;        // market (v=null, если источник не дал)
    utilization?: Num;          // market, venue
    lltv?: Num;                 // market
    url?: string;               // страница в приложении протокола
    llamaRiskUrl?: string;      // страница DefiLlama Risk, если известна
  };
};

type EdgeKind = "holds" | "deposits_into" | "allocates_to" | "backed_by"
              | "denominated_in" | "collateralized_by" | "priced_by" | "issued_by"
              | "curated_by" | "runs_on" | "lives_on";

type GraphEdge = {
  id: EdgeId;
  from: NodeId;
  to: NodeId;
  kind: EdgeKind;
  mode: "allocation" | "dependency";
  share: Num | null;        // только allocation: доля долларов родителя, 0..1
  usd: Num;                 // долларов портфеля по ребру
  backEdge: boolean;        // true → исключить из раскладки sankey, рисовать дугой
  attrs: { lltv?: Num; role?: "idle" | "liquidity" };
};

type ExitStep = {
  horizon: "now" | "24h" | "7d" | "30d";
  usd: Num;                 // накопительно выводимо к этому горизонту
  share: Num;               // usd / valueUsd, 0..1
  mechanism: "instant" | "queue" | "dex" | "limit-expansion" | "unknown";
  note: string;
};

type CompositionRow = {
  marketId: NodeId | null;          // null → idle
  collateralAssetId: NodeId | null;
  oracleId: NodeId | null;
  oracleKind: "market" | "nav" | "fixed" | "composite" | "unknown" | null;
  allocationUsd: Num;               // аллокация площадки целиком
  shareOfVenue: Num;
  lltv: Num | null;
  utilization: Num | null;
};

type PendingChange = {
  kind: "cap-change" | "adapter-removal" | "new-market" | "other";
  description: string;
  executableAt: IsoTime | null;
  marketId: NodeId | null;
  f: FactId;
};

type Position = {
  id: string;                       // slug, совпадает с хвостом NodeId позиции
  nodeId: NodeId;
  venueId: NodeId | null;           // null для простого ERC-20
  label: string;
  protocol: "aave-v3" | "morpho-vault-v1" | "morpho-vault-v2" | "erc4626" | "erc20";
  chainId: ChainId;
  tokenAddress: Address;
  denomAssetId: NodeId;
  balanceToken: Num;
  valueUsd: Num;
  sharePrice: Num | null;
  apy: { stated: Num | null; base: Num | null; reward: Num | null };
  exit: { steps: ExitStep[]; poolFreeUsd: Num | null; poolTotalUsd: Num | null; positionToFree: Num | null };
  composition: CompositionRow[];
  pending: PendingChange[];
};

type ExposureAxisId = "protocol" | "venue" | "denomination" | "chain"
                    | "collateral" | "issuer" | "oracle" | "curator";

type ExposureRow = {
  nodeId: NodeId;
  usd: Num;
  shareOfPortfolio: Num;
  paths: { nodeIds: NodeId[]; usd: number }[];   // до 3 крупнейших
};

type ExposureAxis = {
  axis: ExposureAxisId;
  partition: boolean;               // true для protocol, venue, denomination, chain
  rows: ExposureRow[];              // по убыванию usd
  nEff: Num | null;                 // только при partition=true
  top1Share: Num;
};

type SourceHealth = { id: string; label: string; ok: boolean; fetchedAt: IsoTime | null; error: string | null };

type Signal = { level: "attention" | "alarm"; code: string; text: string; nodeId: NodeId | null; f: FactId | null };

type Snapshot = {
  schemaVersion: "1.0";
  id: string;                       // `${asOf}` без двоеточий или "demo"
  asOf: IsoTime;
  synthetic: boolean;               // true для демо — UI обязан показывать плашку
  wallets: { id: NodeId; label: string; address: Address }[];
  blocks: Record<string, number>;   // ключ — chainId строкой
  totals: { valueUsd: Num; withdrawableNowUsd: Num; statedApy: Num };
  status: { level: "ok" | "attention" | "alarm"; signals: Signal[] };
  graph: { nodes: GraphNode[]; edges: GraphEdge[] };
  positions: Position[];
  exposure: ExposureAxis[];         // все 8 осей, в порядке ExposureAxisId
  facts: Record<FactId, Fact>;
  sources: SourceHealth[];
};
```

Инварианты снимка (проверяются `fixtures:check` и тестами ядра):

1. Каждый `FactId`, встреченный в любом `Num.f`, `PendingChange.f`, `Signal.f`, существует в `facts`.
2. Каждый `NodeId` в рёбрах, позициях и экспозиции существует в `graph.nodes`.
3. Для каждого узла сумма `share.v` исходящих аллокационных рёбер одного `kind` ≤ 1 + 1e-9.
4. Сумма `valueUsd` позиций равна `totals.valueUsd` с точностью 0.01.
5. Для осей с `partition: true` сумма `shareOfPortfolio` равна 1 ± 1e-6.
6. Граф без рёбер `backEdge: true`, ограниченный аллокационными рёбрами, ацикличен.
7. Все адреса в нижнем регистре.

### 9.4. Стресс: запрос и ответ

```ts
type Shock =
  | { type: "asset_price";   assetId: NodeId; dropPct: number; oracleFollows: boolean | "auto" }
  | { type: "asset_default"; assetId: NodeId; recovery: number }
  | { type: "oracle_failure"; oracleId: NodeId }                      // эквивалент: рынок теряет всё предложение (верхняя граница)
  | { type: "venue_failure"; nodeId: NodeId; lossPct: number };       // venue | market | protocol | curator

type StressAssumptions = {
  liquidationEfficiency: number;                 // 0..1, по умолчанию 0.9
  ltvProfile: "market-average" | "at-lltv";      // по умолчанию market-average
};

type StressRequest = {
  snapshotId: string | "latest";
  shocks: Shock[];                               // 1..8
  assumptions?: Partial<StressAssumptions>;
};

type TraceRule = "shock_origin" | "backing_passthrough" | "market_bad_debt" | "market_drain_bound"
               | "vault_socialization" | "direct_revaluation" | "venue_failure" | "position_loss";

type TraceStep = {
  step: number;             // порядок волны: 0 — узел шока, далее по возрастанию расстояния до wallet
  nodeId: NodeId;
  viaEdgeId: EdgeId | null;
  rule: TraceRule;
  lossShare: number;        // доля убытка узла, 0..1
  lossUsd: number;          // убыток в долларах портфеля, прошедший через узел
  formula: string;          // человекочитаемая, напр. "max(0, B − V·(1−x)) / S"
  inputs: Record<string, number>;
};

type StressResult = {
  snapshotId: string;
  shocks: Shock[];
  assumptions: StressAssumptions;                // с подставленными значениями по умолчанию
  totalLossUsd: Range;
  totalLossShare: Range;                         // от totals.valueUsd
  positions: { positionId: string; lossUsd: Range; lossShare: Range; rules: TraceRule[] }[];   // все позиции, включая нулевые
  trace: TraceStep[];                            // отсортирован по step
  notModelled: { nodeId: NodeId; reason: string }[];
};

type StressPreset = { id: string; title: string; description: string; request: StressRequest };
```

`oracleFollows: "auto"` выводится из `oracleKind` рынка: `market` и `composite` → true; `fixed`, `nav`, `unknown` → false.

Сигнатуры ядра (engine-агент реализует, web-агент в фазе 1 не вызывает):

```ts
// @lookthrough/core
function buildSnapshot(inputs: CollectInputs, registry: Registry, now: IsoTime): Snapshot;
function computeExposure(snapshot: Pick<Snapshot, "graph" | "positions" | "totals">): ExposureAxis[];
function runStress(snapshot: Snapshot, request: StressRequest): StressResult;
```

`CollectInputs` — внутренний тип engine-агента (то, что возвращают адаптеры); его форма фиксируется файлом `fixtures/demo/inputs.json` на этапе 0 и схемой `CollectInputs` в `packages/schema`.

### 9.5. HTTP API

Сервер: Hono на Node, порт `8787`, префикс `/api`, только `127.0.0.1` по умолчанию. Ответы — JSON. Ошибка: `{ "error": { "code": string, "message": string } }` с кодом 400, 404 или 500.

| Метод и путь | Ответ | Примечание |
|---|---|---|
| `GET /api/health` | `{ ok: true, version: string, mode: "demo" \| "live", lastSnapshotAt: IsoTime \| null }` | |
| `GET /api/snapshot` | `Snapshot` | последний; 404 `no_snapshot`, если нет |
| `GET /api/snapshots` | `{ items: { id: string; asOf: IsoTime; valueUsd: number }[] }` | по убыванию времени, до 500 |
| `GET /api/snapshots/:id` | `Snapshot` | 404 `not_found` |
| `GET /api/presets` | `{ items: StressPreset[] }` | |
| `POST /api/stress` | `StressResult` | тело — `StressRequest`; 400 `invalid_request` с текстом zod-ошибки |
| `POST /api/collect` | `{ snapshotId: string }` | в режиме `demo` — 400 `demo_mode` |

Режимы сервера: `--demo` отдаёт `fixtures/demo/snapshot.json` и считает стресс ядром по нему; `live` читает конфиг `lookthrough.config.json` (в `.gitignore`) с адресами и URL RPC из переменных окружения.

### 9.6. Клиент данных в web

Web-агент пишет все обращения через два интерфейса, чтобы источник менялся одной строкой:

```ts
interface SnapshotClient { latest(): Promise<Snapshot>; presets(): Promise<StressPreset[]>; }
interface StressClient   { run(req: StressRequest): Promise<StressResult>; }
```

Реализации фазы 1: `Fixture*Client` (импортирует JSON из `fixtures/demo`; для запроса, совпадающего с пресетом, возвращает его результат; для произвольного — результат ближайшего пресета с тем же набором `type`+целевой узел и полем `approximate: true` в обёртке клиента) и `Http*Client` (API из §9.5). Выбор — переменной `VITE_DATA_SOURCE=fixture|http`, по умолчанию `fixture`. Третья реализация, `LocalStressClient` (ядро в Web Worker), добавляется на этапе интеграции (§11.4).

## 10. План фикстур

Демо-портфель синтетический: кошелёк `wallet:demo` с адресом-заглушкой `0x1111111111111111111111111111111111111111`, сумма ровно $100,000, все числа придуманы и округлены. `Snapshot.synthetic = true`, все `Fact.source` имеют `kind: "fixture"`. Реальные публичные протоколы используются как знакомые ориентиры; площадка с проблемным залогом — вымышленная, чтобы не приписывать реальному куратору несуществующих аллокаций.

| # | Позиция (`id`) | Протокол | Сеть | $ | Назначение в демо |
|---|---|---|---|---|---|
| 1 | `aave-usdc` | aave-v3 | 1 | 30,000 | общий пул, оценка pro-rata, мгновенный выход |
| 2 | `steakhouse-usdc` | morpho-vault-v1 | 1 | 25,000 | «чистый» vault: рынки wstETH (45%), cbBTC (35%), idle (20%) |
| 3 | `hightide-usdc` | morpho-vault-v2 | 1 | 20,000 | вымышленный vault с проблемным залогом, см. ниже |
| 4 | `sky-susds` | erc4626 | 1 | 15,000 | generic ERC-4626, обеспечение из реестра |
| 5 | `wsteth` | erc20 | 1 | 7,000 | волатильный актив, прямая переоценка |
| 6 | `usdc-idle-base` | erc20 | 8453 | 3,000 | простой остаток, вторая сеть |

Вымышленный `hightide-usdc` (TVL $80,000,000; адрес-заглушка `0x2222…2222`):

| Рынок | Доля vault | S, $M | B, $M | V, $M | LLTV | Оракул |
|---|---|---|---|---|---|---|
| yUSD-demo / USDC | 40% ($32M) | 50 | 45 | 52 | 0.915 | fixed |
| sUSDS / USDC | 30% ($24M) | 200 | 170 | 185 | 0.965 | nav |
| wstETH / USDC | 20% ($16M) | 300 | 240 | 330 | 0.86 | market |
| idle | 10% ($8M) | — | — | — | — | — |

Обеспечение вымышленных активов (адреса-заглушки `0x3333…3333`, `0x4444…4444`): `yUSD-demo` → 60% `opaque:offchain-fund-demo`, 40% `rUSD-demo`; `rUSD-demo` → 50% `yUSD-demo` (обратное ребро, флаг `loop`), 50% USDC. Один pending-элемент у `hightide-usdc`: повышение капа рынка yUSD-demo, исполнимо через 3 дня от `asOf`.

Адреса реальных контрактов (USDC, wstETH, cbBTC, sUSDS, aToken USDC, vault Steakhouse USDC `0xbeef01735c132ada46aa9aa4c54623caa92a64cb`) берутся на этапе 0 из официальной документации протоколов и вносятся в `fixtures/allowlist-addresses.txt`. Адрес, который не удалось подтвердить по документации, не придумывается: позиция получает заглушку и пометку в `label` «(demo address)».

Пресеты и ожидаемые результаты (`fixtures/demo/stress/`):

| `id` | Шок | Что демонстрирует |
|---|---|---|
| `yusd-collapse` | `asset_price` yUSD-demo, `dropPct` 0.8, `oracleFollows: "auto"` | главный сценарий: неподвижный оракул, убыток через «USDC vault» |
| `usdc-depeg-10` | `asset_default` USDC, `recovery` 0.9 | прямая переоценка по всему портфелю |
| `eth-crash-40` | `asset_price` wstETH, `dropPct` 0.4, `oracleFollows: "auto"` | живой оракул, ликвидации, `notModelled` для Aave |
| `hightide-exploit` | `venue_failure` venue hightide, `lossPct` 1 | отказ площадки |

Эталонный расчёт `yusd-collapse` (обязан сойтись у этапа 0 и у ядра до цента):

- рынок yUSD-demo: `V' = 52 × (1 − 0.8) = 10.4`; `badDebt = max(0, 45 − 10.4) = 34.6`; `lossShare = 34.6 / 50 = 0.692`;
- vault: `loss = 32 × 0.692 = 22.144`; `lossShare_vault = 22.144 / 80 = 0.2768`;
- позиция: `20,000 × 0.2768 = 5,536.00`;
- верхняя граница (рынок теряет всё предложение): `32 / 80 = 0.4` → `8,000.00`; нижняя равна `v` (`η` не участвует, ликвидаций нет);
- портфель: `totalLossUsd = { v: 5536, low: 5536, high: 8000 }`, `totalLossShare.v = 0.05536`;
- трасса: `shock_origin` (asset yUSD-demo) → `market_bad_debt` (market) → `vault_socialization` (venue) → `position_loss` (position); отдельным шагом `backing_passthrough` на `rUSD-demo` с `drop = 0.5 × 0.8 = 0.4` и нулевым убытком портфеля (актив не в залоге ни у одной позиции).

Остальные три пресета этап 0 считает вручную по формулам §7 A2 и записывает в JSON; после готовности ядра `pnpm fixtures:check` пересчитывает их из `inputs.json` и сравнивает с допуском 0.01 USD. Расхождение решается по формулам PRD, а не правкой под код.

Записанные ответы (`fixtures/recorded/`, engine-агент): ответы Morpho REST и результаты `eth_call` для публичных vault и резервов, без какого-либо пользовательского адреса (балансы запрашиваются для адреса-заглушки или не запрашиваются).

## 11. План работ фазы 1

### 11.1. Этап 0 — заморозка контракта (оркестратор, до запуска агентов)

Один исполнитель, последовательно. Результат — коммит, от которого стартуют оба агента (каждый в своём worktree).

- Корневые конфиги: `package.json` со скриптами из §12, `pnpm-workspace.yaml`, `tsconfig.base.json`, `biome.json`, `.mise.toml`, `.gitignore` (включая `lookthrough.config.json`, `.env*`, `*.db`, `.private-denylist`), `LICENSE`.
- `packages/schema`: zod-схемы всех типов §9.2–9.5 и `CollectInputs`, выведенные типы, экспорт JSON Schema.
- `fixtures/demo/*` по §10, `fixtures/allowlist-addresses.txt`.
- `scripts/check-privacy.mjs`: падает, если в отслеживаемых файлах есть строка из локального `.private-denylist` (файл не коммитится; Майк кладёт туда свой адрес и идентификаторы) или 40-hex адрес вне allowlist.
- Пустые пакеты `core`, `adapters`, `server`, `web` с `package.json` и скриптами-заглушками, чтобы `pnpm -r typecheck` проходил.

Приёмка этапа 0: `pnpm install --frozen-lockfile && pnpm typecheck && pnpm lint && pnpm check:privacy && pnpm --filter @lookthrough/schema test` — зелёные; тест схемы валидирует все файлы `fixtures/demo` и инварианты 1–7 из §9.3.

### 11.2. Поток engine-агента

| ID | Задача | Критерии приёмки |
|---|---|---|
| E1 | `core/graph` + `core/exposure`: сборка графа из `CollectInputs` и реестра, обход, оси | `buildSnapshot(inputs.json)` даёт снимок, глубоко равный `fixtures/demo/snapshot.json` (числа с допуском 1e-6, `asOf` передаётся параметром); инварианты 1–7 проходят; петля yUSD↔rUSD помечена `backEdge` и `loop`, обход завершается |
| E2 | `core/exit`: лестница выхода для aave-v3, morpho, erc4626, erc20 | для демо лестницы совпадают с фикстурой; `positionToFree` равен `valueUsd / poolFreeUsd`; при отсутствии данных шаг имеет `mechanism: "unknown"` и `usd.v = null` |
| E3 | `core/stress`: все четыре типа шоков, диапазоны, трасса, `notModelled` | четыре пресета совпадают с `fixtures/demo/stress/*.json` с допуском 0.01; `yusd-collapse` даёт ровно 5536.00 / 8000.00; для `eth-crash-40` Aave присутствует в `notModelled`; property-тесты: убыток монотонен по `dropPct`, `low ≤ v ≤ high`, сумма убытков позиций равна `totalLossUsd.v`, убыток позиции ≤ её `valueUsd` |
| E4 | `adapters`: RPC-клиент на viem (multicall, фиксированный блок на снимок), HTTP-клиент с ретраями и записью provenance; адаптеры `erc20`, `erc4626`, `aave-v3`, `morpho` (vault V1 и V2, рынки, `pending`) | контрактные тесты на `fixtures/recorded` без сети; каждый возвращённый показатель имеет `Fact` с `source.kind` `rpc` или `http`; падение одного источника даёт `SourceHealth.ok = false` и флаг `source-error`, остальные позиции собираются |
| E5 | `registry/*.yaml` + загрузчик с валидацией | записи для USDC, USDT, USDS, sUSDS, DAI, wstETH, stETH, WETH, cbBTC, WBTC и оракулов демо-рынков, у каждой ссылка на источник и `reviewedAt`; неизвестный актив даёт ребро на `opaque` и флаг `unknown-backing` |
| E6 | `apps/server`: CLI `lookthrough collect`, `lookthrough serve [--demo]`, хранилище на `node:sqlite` (таблица `snapshots(id, as_of, value_usd, body_json)`), API из §9.5 | тесты API через `app.request`: все маршруты, коды ошибок, валидация тела `POST /stress`; `serve --demo` отвечает без сети и без конфига; сервер слушает только `127.0.0.1` |
| E7 | `scripts/fixtures-check.mjs`, README-раздел про запуск | `pnpm fixtures:check` зелёный; `pnpm check:privacy` зелёный |

Ограничения: `packages/core` не импортирует `node:*`, `viem`, сетевые модули (проверяется правилом линтера или тестом на импорты). Логи не содержат адресов кошельков полностью (маска `0x1234…abcd`). Ключи RPC — только из переменных окружения.

Команды приёмки engine-потока:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm --filter @lookthrough/schema test
pnpm --filter @lookthrough/core test
pnpm --filter @lookthrough/adapters test
pnpm --filter @lookthrough/server test
pnpm fixtures:check
pnpm check:privacy
pnpm --filter @lookthrough/server exec tsx src/cli.ts serve --demo --port 8787 &
curl -sf http://127.0.0.1:8787/api/health
curl -sf http://127.0.0.1:8787/api/snapshot | head -c 200
curl -sf -X POST http://127.0.0.1:8787/api/stress -H 'content-type: application/json' \
  -d @fixtures/demo/presets.yusd-collapse.request.json
```

(Файл `presets.yusd-collapse.request.json` — тело запроса пресета, кладётся этапом 0 рядом с `presets.json`.)

### 11.3. Поток web-агента

Стек: React, Vite, TypeScript, Tailwind CSS 4, TanStack Query, `d3-sankey` + `d3-shape` + `d3-scale`, `motion`, Vitest + Testing Library, Playwright. Без UI-китов и без графовых WebGL-библиотек.

| ID | Задача | Критерии приёмки |
|---|---|---|
| W1 | Каркас: роутинг (`/`, `/map`, `/stress`, `/position/:id`), темы, токены типографики, клиенты данных из §9.6 | `VITE_DATA_SOURCE=fixture` работает без сервера; ответы валидируются zod-схемой, при невалидных данных — экран ошибки с текстом, а не пустая страница; плашка «Synthetic demo data» при `snapshot.synthetic` |
| W2 | Компонент `Figure` + Provenance popover | любое число на любом экране отрисовано через `Figure`; клик показывает источник, блок или URL, время, `confidence`; `v = null` рисуется как «—» с причиной; `estimate` и `bound` визуально отличимы от `exact` |
| W3 | Overview | итог, выводимо сейчас, заявленный APY, статус и сигналы, три крупнейшие строки пересекающихся осей, состояние источников |
| W4 | Exposure Map | sankey по `depth`; рёбра `backEdge` исключены из раскладки и нарисованы дугами; `opaque` заштрихован; переключатель 8 осей; для осей без разбиения нет суммы 100% и нет `N_eff`; hover подсвечивает `paths`; клик открывает панель узла со ссылками `url` и `llamaRiskUrl`; работает с клавиатуры (Tab по узлам, Enter открывает панель) |
| W5 | Stress Lab | пресеты из `presets()`; ползунки `dropPct`, `recovery`, `lossPct` и переключатель `oracleFollows`; волна анимируется по `trace.step` (при `prefers-reduced-motion` — без анимации, конечное состояние сразу); счётчик показывает `v` и диапазон `low–high`; блоки «Assumptions» и «Not modelled» всегда видны; при ответе с `approximate: true` — заметная пометка |
| W6 | Position | лестница выхода по четырём горизонтам, таблица состава, цена доли, pending-изменения, `positionToFree` |
| W7 | Качество | светлая и тёмная темы на всех экранах; ширина от 1024 px без горизонтальной прокрутки, на 390 px карта заменяется таблицей той же оси; контраст текста не ниже AA; нет обращений к сети, кроме настроенного API (никаких шрифтов и аналитики с CDN) |

Ограничения: web-агент не пересчитывает финансовые числа сам (допустимо только форматирование и агрегаты отображения вроде суммы видимых строк); не меняет фикстуры; тексты UI — английские.

Команды приёмки web-потока:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm --filter @lookthrough/web test
pnpm --filter @lookthrough/web build
pnpm --filter @lookthrough/web exec playwright install chromium
pnpm --filter @lookthrough/web e2e
pnpm check:privacy
```

Обязательные e2e-сценарии (Playwright, источник `fixture`):

1. Overview показывает `$100,000` и плашку синтетических данных.
2. На карте клик по узлу yUSD-demo открывает панель с флагами `loop` и `fixed-oracle`.
3. Переключение оси на `issuer` скрывает `N_eff`; на `protocol` — показывает.
4. В Stress Lab пресет `yusd-collapse` приводит счётчик к `$5,536` с диапазоном до `$8,000`, блок «Not modelled» отрисован.
5. Клик по итоговой сумме открывает provenance popover с `kind: fixture`.
6. Тёмная тема: снимок экрана карты без ошибок консоли.

### 11.4. Интеграция (после слияния обоих потоков, один исполнитель)

- `LocalStressClient`: `runStress` из `@lookthrough/core` в Web Worker; становится источником по умолчанию для статической сборки.
- `VITE_DATA_SOURCE=http` против `serve --demo`: e2e-сценарии 1–6 проходят без изменений.
- Произвольное положение ползунка даёт точный результат (пометка `approximate` исчезает).
- Прогон на живых данных: Майк локально запускает `collect` со своим адресом, сверяет суммы с кошельком (расхождение < 0.5%). Результат в репозиторий не попадает.

Приёмка фазы 1: все команды из §11.2 и §11.3 зелёные на объединённой ветке; статическая сборка открывается с файлового сервера без бэкенда; живой прогон сошёлся.

## 12. Корневые скрипты

```json
{
  "scripts": {
    "typecheck": "pnpm -r typecheck",
    "lint": "biome check .",
    "test": "pnpm -r test",
    "fixtures:check": "node scripts/fixtures-check.mjs",
    "check:privacy": "node scripts/check-privacy.mjs",
    "dev": "pnpm --parallel --filter @lookthrough/server --filter @lookthrough/web dev",
    "build": "pnpm -r build"
  }
}
```

В каждом пакете обязательны скрипты `typecheck` (`tsc --noEmit`) и `test` (`vitest run`); в `web` дополнительно `build`, `dev`, `e2e`.

## 13. Дорожная карта

**Фаза 1 — ядро и четыре экрана** (§9–11). Результат: Майк видит свой портфель локально; демо на синтетике работает как статический сайт. Публично не анонсируется.

**Фаза 2 — доверие и ежедневная польза.** Повтор одного инцидента (A9) с экраном Replay; адаптеры Maple, Fluid, Lido и вторая сеть в живом сборе; будущий граф (A7) и diff снимков; реализованная доходность (A8); порог безубыточности (A3); планировщик сбора и уведомления вебхуками (ntfy, Telegram Bot API) с пресетами правил из порогов Sentinel; «убыток, если выйдешь последним». Результат: публичный запуск, Sentinel выключается.

**Фаза 3 — глубина.** Распределение заёмщиков и глубина DEX для A2; детекция изменений (A6); потоки и радар оттока (A5); Timeline; второй и третий инциденты; исследование режима «всё в браузере».

**Non-goals:** торговля и подписи транзакций, рекомендации по перекладке, CEX-балансы, налоги, LP-позиции и перпы, сети вне EVM, собственные рейтинги и баллы, оценка вероятностей событий, хостед-сервис с вводом чужих адресов.

## 14. Главный «вау» для запуска

**Повтор: «72 часа до xUSD глазами депозитора».** Читатель открывает демо и видит портфель с позицией в vault с нейтральным названием. Карта показывает, что часть денег через рынок с фиксированным оракулом стоит на активе с непрозрачным обеспечением и петлёй. Ползунок времени проходит по дням до раскрытия потерь; затем шок, красная волна идёт по графу до позиции, счётчик показывает убыток и диапазон. Каждое число раскрывается до блока и контракта.

Почему именно это: история понятна за минуту, она опирается на реальный случай, и в ней одновременно работают все три отличия продукта — сквозной граф с обеспечением залога, механика переноса убытка и проверяемость. Экран Stress Lab на синтетическом демо из фазы 1 — та же сцена без исторических данных, поэтому фаза 1 строит её механику, а фаза 2 подставляет реальные.

Условие честности: правила и пороги фиксируются коммитом до сборки исторического набора; в повторе показывается и то, чего инструмент не увидел бы.

## 15. Метрики успеха

- Сходимость: сумма портфеля отличается от кошелька меньше чем на 0.5%; эталонные стресс-расчёты совпадают до цента.
- Покрытие чеком: 100% показанных чисел имеют `Fact`; доля `unknown` на демо — только там, где это задумано.
- Время от `git clone` до карты на демо — меньше 5 минут, без ключей и без сети после установки.
- Фаза 2: Майк выключает Sentinel; повтор воспроизводится командой из README на архивном RPC.
- После запуска: внешние PR в реестр и адаптеры.

## 16. Риски

| Риск | Что делаем |
|---|---|
| DefiLlama добавит портфельный вид | Держимся за локальность, открытую методику, повтор и реестр обеспечения; даём ссылки на их страницы вместо соревнования в покрытии |
| Реестр обеспечения устаревает и требует ручного труда | `reviewedAt` и флаг `stale-registry`; неизвестное показывается как `opaque`; формат рассчитан на PR от кураторов и эмитентов |
| Агрегатный A2 примут за прогноз | Диапазон вместо точки, блок допущений и «не смоделировано» на экране всегда, слово «сценарий» в интерфейсе |
| API протоколов меняются (GraphQL Morpho выключается 31.01.2027; REST в версии `v0`) | Только REST и on-chain; контрактные тесты на записанных ответах; состояние источника видно в UI |
| Ограничения бесплатного RPC (логи по 10 блоков, месячная квота) | Фазы 1–2 не используют логи; сбор — десятки вызовов через multicall на снимок |
| Утечка приватных данных в публичный репозиторий | `check:privacy` в CI и в приёмке обоих потоков; агенты не читают каталог Sentinel; конфиг и база в `.gitignore` |
| Юридическое | Дисклеймер, отсутствие рекомендаций и рейтингов, нет хостед-оценки чужих адресов |
| Объём для одного разработчика | Фаза 1 урезана; каждый следующий адаптер — отдельная задача с контрактным тестом |
| Подгонка повтора задним числом | Правила фиксируются до сборки набора; в повторе показываются и пропуски |
| Свежие мажорные версии инструментов под cooldown | Версии выбирает резолвер под cooldown на этапе 0 и фиксирует lockfile; ручное поднятие — только по решению Майка |

## 17. Что Майк решает лично до старта

1. **Лицензия.** Apache-2.0 рекомендована при условии, что платной хостед-версии не планируется. Если планируется — AGPL-3.0, и решить это надо до первого внешнего вклада.
2. **Имя и площадки.** Проверить и занять организацию на GitHub, npm-скоуп `@lookthrough` и домен; при занятости — выбрать запасное имя до этапа 0, потому что оно входит в имена пакетов.
3. **Момент публичности.** Репозиторий можно держать приватным до конца фазы 2 (рекомендация) или открыть сразу после фазы 1 без анонса.
4. **Вымышленный vault в демо рядом с реальными протоколами.** Рекомендация — оставить, с плашкой синтетических данных на каждом экране. Альтернатива — полностью вымышленные названия.
5. **Бюджет на данные в фазе 3.** Распределение заёмщиков требует платного RPC или индексатора; без него A2 остаётся агрегатным.
6. **Публичная связь проекта с собственным портфелем.** Проект вырос из личного монитора; стоит заранее решить, упоминается ли это в README и постах, и в каком объёме.
