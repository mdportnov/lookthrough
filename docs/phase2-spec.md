# Lookthrough — спецификация фазы 2

> Статус: предложение архитектора, 2026-12-12. Источник истины для агентов фазы 2 после принятия оркестратором.
> Язык прозы — русский, идентификаторы, тексты UI и help-копия — английские (как в PRD и redesign.md).
> Опирается на: PRD §7 (A3, A7, A8, A9), §13–14; `docs/redesign.md`; `docs/ARCHITECTURE.md`; `docs/contract-changes.md` (C-01…C-26, P-W1, P-W2).
> Приватность: в документе нет адреса кошелька владельца и его балансов. Числа живого портфеля приводятся только как доли или округлённые суммы, уже опубликованные в redesign.md. Все адреса ниже — публичные контракты протоколов с источником; неподтверждённое помечено **UNVERIFIED**.

Содержание

0. Коротко: решения
1. Что проверено (наблюдения и пробы источников)
2. A8 — реализованная доходность и APY
3. A3 — порог безубыточности
4. A7 — будущий граф
5. История снимков: планировщик, «что изменилось», ряды
6. A9 — повтор инцидента
7. Хвосты фазы 1
8. Изменения контракта (C-27…C-37)
9. UI по экранам и help-копия
10. Фикстуры и план тестов
11. План работ: потоки, владение, приёмка, команды
12. Риски и открытые вопросы

---

## 0. Коротко: решения

| # | Тема | Решение | Почему |
|---|---|---|---|
| D1 | Источник реализованной доходности | Рост цены доли (или индекса дохода) между двумя точками. Порядок источников: (1) собственная история снимков, (2) Morpho REST v0 `…/state/history` (30 дневных точек), (3) архивный `eth_call` на блоке `t − Δ`, если RPC пользователя архивный, (4) иначе `null` с причиной. | Цена доли — то, что реально получил депозитор, после комиссий и с убытками. Бесплатный publicnode без токена не отдаёт состояние старше ~128 блоков (проверено, §1.3), поэтому архив — только опция. Morpho REST отдаёт ровно то, что нужно для Morpho, без ключа. |
| D2 | Заявленный APY | Протокол-родной источник: Aave — `liquidityRate` (есть), Fluid — REST `api.fluid.instadapp.io` (`supplyRate`, `rewardsRate`, б.п.), Maple — GraphQL `api.maple.finance/v2/graphql` (`monthlyApy`), прочие ERC-4626 и Morpho — DefiLlama yields по **курируемому** `llamaPoolId` в `registry/venues.yaml`. Morpho GraphQL не используется. | Morpho GraphQL выключается 2027-01-31 (ответ API: `deprecatedAt 2026-11-19, removalAt 2027-01-31`). В `/pools` DefiLlama нет адреса контракта, а символы неоднозначны (пять пулов `STEAKUSDC`), поэтому автоматическое сопоставление запрещено. |
| D3 | Органика и награды | Органическая часть = реализованный рост цены доли (награды в него не входят, если vault их не реинвестирует). Награды = `apyReward` источника (заявленные, `confidence: estimate`). Итог «с наградами» = органика + награды, показывается отдельной строкой, никогда не смешивается с органикой. | Награды (Merkl и т.п.) идут вне цены доли; их реальную ценность код не проверяет. |
| D4 | A3 | Две метрики на пару (позиция, сценарий): `breakEvenYears = LGD / (APY − APY_ref)` («надбавка окупает сценарий, если он случается реже, чем раз в T лет») и `shockThreshold(N)` — минимальная сила шока, при которой убыток превышает N месяцев доходности позиции (бисекция по параметру сценария на `runStress`). Плюс простое «сценарий стоит M месяцев доходности». Вероятности не оцениваются. | Формула PRD детерминирована; порог шока — прямой ответ на вопрос владельца. `runStress` монотонен по силе шока (property-тест фазы 1), поэтому бисекция корректна. |
| D5 | A7 | Pending-действия применяются к `CollectInputs` (не к снимку) чистой функцией `projectInputs(inputs, until)`, затем обычный `buildSnapshot` и `diffSnapshots(now, future)`. Увеличение капа даёт **верхнюю границу** («может стать до $N»), уменьшение и удаление — точное значение. Для этого pending получает структурные поля (капы до/после) и сервер хранит `inputs_json` рядом со снимком. | Аллокатор, а не таймлок, решает, сколько денег пойдёт в рынок; честная формулировка — граница. Один движок для «сейчас», «будущего» и «повтора». |
| D6 | История | Планировщик внутри `serve` (`--collect-every 6h`, по умолчанию выключен; в UI переключатель) + таблица `points` в SQLite, заполняемая при записи снимка. Новые API: `GET /api/timeline`, `GET /api/diff`. Экран `Changes` (что изменилось со вчера + будущее) и графики на Overview и Position. | Без расписания истории нет: в живой базе сейчас 2 снимка за 10.12, интерфейс показывает «Updated 2d ago». A8 из собственной истории и `share-price-drop` зависят от регулярного сбора. |
| D7 | A9 | Повтор Stream xUSD осуществим на бесплатных данных, но в двух vault Morpho: Usual Boosted USDC (Ethereum, убыток через sdeUSD виден в цене доли, −3.56% за час 11.11.2025) и MEV Capital USDC (Arbitrum, убыток $652K скрыт от цены доли). Набор `fixtures/incidents/stream-xusd-2025-11/` (CC BY 4.0) записывается из Morpho GraphQL (до его удаления 2027-01-31), архивного `eth_call` (`eth.drpc.org`) и DefiLlama; правила с пометкой происхождения фиксируются коммитом до записи; синтетический депозитор $100,000; реестр «на момент t0». | Главный «вау» PRD §14; данные проверены пробами (§6.2). |
| D8 | Хвосты | Демо-пресеты `cbbtc-drop-20` (форма `bound`) и `aave-oracle-freeze` (форма `not-modelled`), проверенные ядром; исправление выхода Maple (`exit: queue` реестра игнорируется); честная метка RPC (env, указывающий на публичный хост, — тоже публичный); UX настройки RPC-ключей; прочее в §7. | Найдено на живом приложении и в коде (§1). |

Порядок работ: этап 0 (оркестратор замораживает схему C-27…C-37 и демо-фикстуры), затем три независимых потока — **engine**, **incident-data**, **web** (§11).

---

## 1. Что проверено

Все пробы выполнены 2026-12-12 с машины разработчика, без пользовательских адресов (запросы только к публичным контрактам и API).

### 1.1 Живое приложение (http://localhost:5173, live; http://localhost:4317, demo)

| # | Наблюдение | Где | Класс |
|---|---|---|---|
| O1 | Снимок двухдневной давности («Updated 2d ago»), в базе 2 снимка, оба от 2026-12-10. Расписания сбора нет. | Header, `lookthrough.db` (`count(*) = 2`) | история |
| O2 | APY «—» у Fluid USDC (≈32% портфеля), Sky USDT Savings (Morpho V2, ≈19%), Maple syrupUSDT (≈13%), Lido stETH; заявленный APY покрывает 29% стоимости. | `/positions`, Overview hero | A8 |
| O3 | Maple syrupUSDT: «Withdrawable now 0%», механизм `instant`, хотя `registry/venues.yaml` задаёт `exit: queue`. Поле реестра `exit` не читается ядром (`core/exit.ts` всегда пишет `instant`). | `/positions`, `packages/core/src/exit.ts` | баг |
| O4 | Блок «Who sees your addresses»: обе сети помечены «your RPC · private to your provider», а хост — `ethereum-rpc.publicnode.com` / `base-rpc.publicnode.com`. Переменная окружения указывает на публичный эндпоинт, и UI заявляет приватность, которой нет. | `/wallets` | баг (приватность) |
| O5 | Колонка Signals у Fluid USDC — «—», хотя на позиции висит `unmapped-venue` тяжести 3; у Maple — «1». Сигнал `unmapped-venue` не несёт `positionIds` позиции или web считает только risk. | `/positions` | баг (проверить) |
| O6 | В демо нет ни одного пресета формы `bound` и `not-modelled`: все четыре — `range` или `point`. Заголовки §3.4.4 этих форм нигде не отрисовываются на демо и не покрыты e2e. | `fixtures/demo/stress/*.json` | хвост |
| O7 | Нет UI-инструкции, как задать RPC-ключ: имя переменной (`envVar`) есть в API (`RpcSource.envVar`), но страница его не показывает. | `/wallets`, `/wallets/add` | хвост |

### 1.2 Данные о доходности

| Источник | Проба | Результат | Вердикт |
|---|---|---|---|
| Morpho REST v0, vault | `GET https://api.morpho.org/v0/vaults-v1/1:0xbeef…64cb` | имя, куратор, `fee_wad`, `timelock_seconds`; **полей APY нет** | для APY не годится |
| Morpho REST v0, состояние | `GET …/vaults-v1/{chain}:{addr}/state` | `total_assets`, `total_supply`, `withdrawable_assets`, `share_price_ray`, `last_indexed_block` | годится: цена доли сейчас |
| Morpho REST v0, история | `GET …/vaults-v1/{sel}/state/history`, `…/vaults-v2/{sel}/state/history` | 32 точки: дневные с 2026-11-12 00:00 UTC + текущая; поля как у `/state` (V2 ещё `allocated_assets`, `idle_assets`); параметры диапазона (`start_timestamp`, `from`, `interval`) игнорируются | годится для 7d и 30d; старше 30 дней нет. Пример: Steakhouse USDC, 30 дней → 3.20% годовых по `share_price_ray` |
| Morpho REST v0, рынок | `GET …/blue/markets/{sel}/state` | ещё `rate_at_target_per_second_wad`, `fee_wad`, `last_accrual_timestamp` | для APY рынка нужна формула IRM; в фазе 2 не делаем |
| Morpho GraphQL | `vaultByAddress{state{apy netApy netApyExcludingRewards fee}}`, `vaultV2ByAddress{apy netApy avgNetApy}` | работает, но каждое поле в `extensions.warnings`: `GraphQL API retirement`, `removalAt 2027-01-31` | **не использовать** в живом сборе; для A9 — записать сейчас (§6) |
| DefiLlama yields | `GET https://yields.llama.fi/pools` (10 МБ, 15,057 пулов) | поля `apyBase`, `apyReward`, `rewardTokens`, `apyMean30d`, `apyBase7d`, `underlyingTokens`, `poolMeta`; **нет адреса пула**; `pool` — UUID; пять пулов с символом `STEAKUSDC` | только по курируемому `llamaPoolId` |
| DefiLlama chart | `GET https://yields.llama.fi/chart/{pool}` | дневная история с июля 2025: `apy`, `apyBase`, `apyReward`, `tvlUsd`, `pricePerShare` (у Maple `null`) | годится для «заявленного» ряда и сверки TVL |
| Fluid | `GET https://api.fluid.instadapp.io/v2/lending/1/tokens` | по fToken: `supplyRate`, `rewardsRate`, `totalRate` в б.п. (USDC: 387 → 3.87%), `convertToAssets`, `liquiditySupplyData { withdrawalLimit, expandPercent, expandDuration, withdrawable }` | годится для заявленного APY и, попутно, для лестницы выхода Fluid (`limit-expansion`) |
| Maple | `POST https://api.maple.finance/v2/graphql` `poolV2(id){ monthlyApy spotApy apyData{apy} }` | syrupUSDC: `monthlyApy = 52001948330000000000000000000` → 0.0520 при масштабе 1e30; интроспекция выключена | годится с оговоркой: масштаб 1e30 выведен по сверке с DefiLlama (5.02%), а не по документации — тест сверки обязателен (§2.5) |

### 1.3 Архивные чтения

| Проба | Результат |
|---|---|
| `eth_call` USDC `totalSupply()` на `head − 64`, publicnode Ethereum | ответ есть |
| то же на `head − 127`, `−128`, `−1000`, `−7200`, `−50400`, на блоках 2025 года | `-32602 "Archive requests require a personal token. Get one at: https://www.allnodes.com/publicnode"` |
| то же, publicnode Base, блок `0x2000000` | та же ошибка |

Вывод: бесплатный publicnode без токена хранит состояние только последних ~128 блоков. Чтения на блоке 7 или 30 дней назад и любой повтор инцидента по RPC требуют архивного RPC пользователя (персональный токен Allnodes/publicnode, Alchemy, Infura, собственный узел). Условия бесплатного токена Allnodes не проверены — **UNVERIFIED**. Поэтому архив — третий, опциональный источник A8, а набор данных A9 собирается один раз и коммитится (§6).

---

## 2. A8 — реализованная доходность и APY

### 2.1 Определения

- **Цена доли** `P(t)`: количество базового актива за одну долю. ERC-4626 и Morpho — `convertToAssets(10^shareDecimals) / 10^assetDecimals`; Morpho REST — `share_price_ray / 1e27` (нормировано на decimals vault и актива — проверить в контрактном тесте: для V2 `decimals_offset = 12`); Aave — `getReserveNormalizedIncome(asset) / 1e27` (aToken растёт балансом, индекс дохода — эквивалент цены доли); Lido stETH — `getPooledEthByShares(1e18) / 1e18` (ребейз; эквивалент).
- **Реализованный APY за окно** `Δ` (секунды между точками, не номинальные 7 или 30 дней):

```
r      = P(t) / P(t − Δ) − 1                       простая доходность окна
APY_Δ  = (1 + r)^(SECONDS_PER_YEAR / Δ) − 1         SECONDS_PER_YEAR = 31_536_000
```

  Отрицательные значения допустимы (списание убытка). Окно принимается, если `Δ ≥ 0.8 × номинала` (7d: ≥ 5.6 суток; 30d: ≥ 24 суток), иначе `null` с причиной `window-too-short`.
- **Органика** — `APY_30d` (если нет, `APY_7d`). Это доходность депозитора после комиссий vault.
- **Заявленный** (`stated`) — что сообщает протокол или агрегатор; `base` — его органическая часть, `reward` — награды.
- **Эффективный с наградами** — `organic + reward`, только если обе части известны; иначе не выводится.

### 2.2 Источники и порядок (по позиции, первый успешный)

| Протокол позиции | Цена доли сейчас | Точка `t − Δ` | Заявленный `stated/base/reward` |
|---|---|---|---|
| `morpho-vault-v1/v2` | RPC `convertToAssets` (уже читается) | 1) своя история; 2) Morpho REST `state/history`, ближайшая дневная точка ≤ `t − Δ`; 3) архивный RPC | DefiLlama по `llamaPoolId` (если есть в реестре), иначе `null` |
| `erc4626` Fluid | RPC | 1) своя история; 3) архивный RPC | Fluid REST: `base = supplyRate/1e4`, `reward = rewardsRate/1e4`, `stated = totalRate/1e4` |
| `erc4626` Maple | RPC | 1) своя история; 3) архивный RPC | Maple GraphQL: `stated = base = monthlyApy / 1e30`, `reward = null` |
| `erc4626` прочие (Sky sUSDS и т.д.) | RPC | 1); 3) | DefiLlama по `llamaPoolId` |
| `aave-v3` | `getReserveNormalizedIncome` на блоке снимка (новое чтение) | 1); 3) | как сейчас: `liquidityRate` (`stated = base`), `reward` из DefiLlama по `llamaPoolId`, если задан |
| `erc20` с записью `yield: rebasing` в реестре (stETH) | `getPooledEthByShares(1e18)` | 1); 3) | DefiLlama по `llamaPoolId` |
| `erc20` прочие | — | — | `apy.kind: "none"` (не приносит дохода), а не «—» |

Правила:

- **Своя история**: в таблице `points` (§5.2) ищется самая поздняя точка этой позиции с `as_of ≤ t − Δ` и `as_of ≥ t − 1.25Δ`; цена доли берётся из её `sharePrice` с тем же `FactId`-источником (`derived` с входом — id снимка и факта).
- **Архив**: блок для момента `T` находится по времени — `guess = head − (now − T)/blockTime` (Ethereum 12 с, Base 2 с), затем до 4 итераций `eth_getBlockByNumber` с коррекцией `(ts − T)/blockTime`; принимается блок с `|ts − T| ≤ 2 × blockTime`. Первое архивное чтение за сбор — проба; ошибка архива (JSON-RPC `-32602`, `-32000 missing trie node`, `header not found`) классифицируется как новый вид `RpcError.kind = "no-archive"` (C-31) и отключает архив для этой сети до конца сбора. Текст провайдера не сохраняется (C-20 в силе: классификация по коду и подстроке делается в памяти, наружу уходит только `kind`).
- **DefiLlama**: `/pools` скачивается не чаще раза в 6 часов на процесс (10 МБ), кэш в памяти сервера; из него берутся только строки с `pool ∈ {llamaPoolId из реестра}`. Сверка: если `|tvlUsd_llama − tvlUsd_venue| / tvlUsd_venue > 0.25`, факт получает `confidence: estimate` и сигнал `yield-source-mismatch` (coverage, 1). Это защита от ошибочного `llamaPoolId`.
- Порядок «своя история → REST → архив» выбран так, чтобы самый дешёвый и полностью локальный источник шёл первым, а архив дёргался только при пустой истории.

### 2.3 Provenance

| FactId | Источник |
|---|---|
| `pos:{id}.apy.realized7d`, `…realized30d` | `derived`, формула `(P_t / P_{t−Δ})^(31536000/Δ) − 1`, входы — два факта цены доли и факт `Δ` |
| `pos:{id}.sharePriceAt.{window}` | `rpc` (блок прошлого), `http` (Morpho REST, `jsonPath: $.data[i].share_price_ray`) или `derived` из точки своей истории (`formula: "snapshot {id} sharePrice"`) |
| `pos:{id}.apy.window.{window}` | `derived`, unit `seconds` |
| `pos:{id}.apy.stated|base|reward` | `http` (Fluid/Maple/DefiLlama с `jsonPath`), `rpc` (Aave) |
| `reference.usd.{chainId}` | `rpc` Aave v3 USDC `liquidityRate` или `assumption` `apy-ref-override` |

`confidence`: реализованный из RPC — `exact`; из Morpho REST — `exact` (индексатор протокола); из своей истории — `exact`; заявленный DefiLlama — `estimate`; награды — всегда `estimate`.

### 2.4 Сигналы A8 (дополняют C-22)

| code | category | severity | Условие |
|---|---|---|---|
| `yield-gap` | risk | 1; 2, если позиция > 10% портфеля | известны `stated` и `realized30d`, и `stated − realized30d > max(0.01, 0.3 × stated)` (заявлено заметно больше, чем получено) |
| `negative-yield` | risk | 3 | `realized7d < −0.001` (цена доли падала за неделю); дополняет `share-price-drop`, который смотрит только на предыдущий снимок |
| `yield-source-mismatch` | coverage | 1 | сверка TVL с DefiLlama не прошла |

### 2.5 Тесты A8

- Ядро: `realizedApy(P0, P1, Δ)` — 0 при равных ценах; `Δ = 1 год`, `P1/P0 = 1.05` → 0.05 ± 1e-12; отрицательная доходность; окно короче 0.8 номинала → `null`.
- Адаптеры на записях (`fixtures/recorded/yield.json`, без пользовательских адресов): Morpho `state/history` (Steakhouse USDC) → 30d APY совпадает с ручным расчётом по записанным `share_price_ray`; Fluid `/v2/lending/1/tokens` → `base 0.0387`; Maple GraphQL → `stated` в `[0.01, 0.20]` (тест масштаба 1e30: значение вне диапазона валит адаптер с `decode`, а не пишет 52 000 000%); DefiLlama `chart` и `/pools` (урезанные до 3 строк) → поля и сверка TVL; архив: ответ `-32602` → `kind: no-archive`, позиция получает `realized*.v = null` с причиной, сбор не падает.

---

## 3. A3 — порог безубыточности

### 3.1 Метрики

Для позиции `i` со стоимостью `V_i`, доходностью `APY_i` и сценарием `s` (любой пресет или пользовательский запрос стресса):

- `LGD_i(s) = lossUsd_i(s) / V_i` — берётся тройка `v / low / high` из `runStress`.
- `APY_i` — по умолчанию органика (`realized30d`, иначе `realized7d`, иначе `stated`); какой взят — поле `apyBasis: "realized30d" | "realized7d" | "stated"`. Награды не входят, если пользователь не включил «include rewards».
- `APY_ref` — базовая ставка сети позиции: Aave v3 USDC supply APY на той же сети, читается в каждом сборе независимо от портфеля (C-30, `snapshot.reference`). Переопределение — `config.apyRef` (число), факт `assumption`.

Три числа:

```
premium            = APY_i − APY_ref
monthsOfYield(s)   = lossUsd_i(s) / (V_i × APY_i / 12)                    сколько месяцев дохода съедает сценарий
breakEvenYears(s)  = LGD_i(s) / premium         (premium > 0, LGD > 0)  «надбавка окупает сценарий, если он
                                                                          случается реже, чем раз в T лет»
shockThreshold(s,N)= min { k ∈ [0,1] : lossUsd_i(s(k)) ≥ V_i × APY_i × N / 12 }
```

где `s(k)` — тот же сценарий с параметром силы `k`: `dropPct` (asset_price), `1 − recovery` (asset_default), `lossPct` (venue_failure). Для `oracle_failure` параметра нет — порог не считается, выводятся только первые два числа. Для многошоковых сценариев все параметры масштабируются одним `k` (`k × исходный параметр / максимум параметров`).

Граничные случаи (каждый — текст, а не число):

| Условие | Вывод |
|---|---|
| `premium ≤ 0` | `breakEvenYears: null`, `reason: "no-premium"` — «This position earns no more than the reference rate, so no scenario is paid for.» |
| `LGD = 0` | `breakEvenYears: null`, `reason: "no-loss"` |
| `APY_i` неизвестен | все три `null`, `reason: "no-yield"` |
| `lossUsd(1) < N месяцев` | `shockThreshold: null`, `reason: "never"` — «Even a total shock costs less than N months of yield.» |
| результат сценария `not-modelled` | все `null`, `reason: "not-modelled"` |

Для `breakEvenYears` и `shockThreshold` считаются оба конца: по `v` и по `high` (`high` даёт более ранний порог). Формулировка UI: «at the central estimate» и «in the worst case».

### 3.2 Алгоритм порога

`runStress` монотонен по силе шока (property-тест фазы 1), но не непрерывен (C-07: граница `high` прыгает, когда `1 − x < LLTV`). Поэтому:

1. сетка `k = 0, 0.02, …, 1` (51 вызов `runStress` на сценарий, общий для всех позиций);
2. для каждой позиции и каждого `N` — первый узел сетки, где порог пройден, затем 20 шагов бисекции внутри ячейки (ещё ≤ 20 вызовов на позицию и `N`);
3. результат округляется вверх до 0.0001.

Стоимость: демо — 4 пресета × (51 + 6 позиций × 3 N × 20) ≈ 1.6k вызовов, каждый < 1 мс. Считается в Web Worker (local) или на сервере (http), не в главном потоке.

### 3.3 Эталон (демо, проверено ядром 2026-12-12)

`hightide-usdc`: `V = 20,000`, `APY = 0.071` (`realized30d` демо-входов, §10.1; по §3.1 органика имеет приоритет над `stated` 0.118), `APY_ref = 0.045` (демо-эталон: Aave USDC демо), сценарий `yusd-collapse`:

- `LGD = 5,536 / 20,000 = 0.2768` (high `0.4`);
- `premium = 0.026`; `breakEvenYears = 0.2768 / 0.026 = 10.65` (high `15.38`) — «надбавка окупает сценарий, если он случается реже, чем раз в ≈10.6 года»;
- `monthsOfYield = 5,536 / (20,000 × 0.071 / 12) = 46.78` (high `67.61`);
- `shockThreshold(N=12)`: порог `1,420`; по `v` — `x* = 0.3053` (аналитически `0.4·(52x − 7)/50 × 20,000 = 1,420` → `x = 0.30529…`), по `high` — `x* = 0.0851` (C-07: при `1 − x < 0.915`, то есть строго `x > 0.085`, верх = всё предложение, `8,000 ≥ 1,420`). Оба значения получены прогоном `runStress` по демо-снимку и совпадают с `fixtures/demo/breakeven/yusd-collapse.json` с допуском 1e-4 (`fixtures-check`).
- Контроль базиса `stated` (если у позиции нет реализованной доходности): 28.15 месяца, раз в 3.79 года, порог 41.83% — закреплено тестом ядра `breakeven.test.ts`.

Обратите внимание на направление: `breakEvenYears` растёт с LGD. Чем тяжелее сценарий, тем реже он должен случаться, чтобы надбавка его окупала; это не «оценка вероятности», а требование к частоте.

---

## 4. A7 — будущий граф

### 4.1 Что меняют pending-действия

Источник — то, что адаптер Morpho уже читает (`pending` в `/vaults-v1/{sel}/allocations` и `/vaults-v2/{sel}/allocations`). Сейчас в `PendingInput` хранится только текст. C-28 добавляет структуру:

```ts
type PendingEffect =
  | { kind: "supply-cap"; market: string; fromUsd: Num; toUsd: Num }          // V1 supply_cap, V2 absolute_cap
  | { kind: "relative-cap"; market: string; from: Num; to: Num }               // V2 relative_cap_wad, 0..1
  | { kind: "market-removal"; market: string }                                  // V1 pending.removal
  | { kind: "adapter-removal"; adapter: Address; markets: string[] }           // V2 adapter pending.removal
  | { kind: "timelock-change" | "other"; note: string };                       // не влияет на граф
```

Новый рынок (кап с 0 на `C` у рынка без аллокации) — частный случай `supply-cap` с `fromUsd = 0`; рынок попадает в `inputs.markets`, потому что адаптер уже загружает рынки с pending (`relevant(…, hasPending)`), — это поведение закрепляется тестом.

### 4.2 Проекция (`core/future.ts`, чистая)

```
projectInputs(inputs, until: IsoTime) → { inputs: CollectInputs (v), inputsHigh: CollectInputs, applied: PendingRef[] }
```

Применяются pending с `executableAt ≤ until` (pending без `executableAt` не применяются и перечисляются как `notApplied`). Для каждой площадки `TVL` и стоимость позиции не меняются (проекция меняет состав, а не размер):

- **уменьшение капа** до `C'` < аллокации `A_m`: `A'_m = C'`, разница уходит в idle — и в `v`, и в `high` (точное следствие: аллокатор обязан вывести);
- **удаление рынка/адаптера**: `A'_m = 0`, сумма уходит в idle (точно);
- **увеличение капа** (абсолютного или относительного): в `v` аллокация не меняется (аллокатор не обязан); в `high` рынок заполняется до `min(C', relCap' × TVL, supply-headroom)`, где headroom не ограничиваем (данных о спросе заёмщиков нет); нужные доллары берутся сначала из idle, затем pro-rata из остальных рынков; если сумма капов меньше `TVL`, остаток — idle.

Затем `buildSnapshot(inputs_v)` и `buildSnapshot(inputs_high)` дают два будущих снимка с `id = "{base}~future-{until}"` и флагом `projected: true` (C-29). `diffSnapshots(now, future_high)` даёт строки «exposure to X can become up to $N» для осей `collateral`, `oracle`, `curator`, `issuer` и для рынков; `diffSnapshots(now, future_v)` — строки «becomes $N» (точные изменения).

Формула для позиции `p` в vault `V` и рынке `m`: `usd_p(m) = V_p × A'_m / TVL_V`; для оси — объединение по C-01 на будущем снимке. Стресс на будущем снимке разрешён (`snapshotId` будущего снимка), что даёт «yusd-collapse через 3 дня: до $X».

### 4.3 Эталон (демо)

Демо-pending: кап рынка yUSD-demo в Hightide с $40M на $60M, `executableAt 2026-12-04T12:00:00Z` (3 дня после `asOf`). `TVL = 80M`, аллокации yUSD 32 / sUSDS 24 / wstETH 16 / idle 8.

- `v`: аллокации не меняются → нулевой diff, текст «No exact changes».
- `high`: yUSD заполняется до `min(60, 80) = 60M`: 8M из idle, ещё 20M pro-rata из sUSDS и wstETH (24:16 → −12M и −8M) → yUSD 60 / sUSDS 12 / wstETH 8 / idle 0. Позиция $20,000: экспозиция на yUSD-demo через Hightide — с `20,000 × 32/80 = $8,000` до `20,000 × 60/80 = $15,000`. Строка: «In 3 days your exposure to yUSD-demo can become up to $15,000 (now $8,000).»
- Стресс `yusd-collapse` на будущем `high`-снимке: рынок теряет `0.692` предложения → vault `60 × 0.692 / 80 = 0.519` → позиция `$10,380`; верх `60/80 × 20,000 = $15,000`. Значения закрепляются в `fixtures/demo/future/` ядром (ручной расчёт выше — контрольный, допуск $0.01).

Здесь есть тонкость: `S` рынка (50M) в демо меньше нового капа (60M). Проекция не меняет `S` рынка (предложение других кредиторов неизвестно), поэтому `lossShare` рынка остаётся 0.692, а доля vault растёт за счёт аллокации. Это записывается как допущение `future-market-supply-unchanged` в `notApplied`/assumptions будущего снимка.

### 4.4 Ограничения (видны в UI)

- Guardian может отменить pending — строка «Can be revoked before it executes».
- Аллокатор может перекладывать деньги без таймлока в пределах уже действующих капов; проекция этого не моделирует (`allocator-discretion` в notModelled будущего снимка).
- Aave, Fluid, Maple, ERC-4626 без pending — будущий граф совпадает с текущим.

---

## 5. История снимков

### 5.1 Планировщик

- `cli serve --collect-every <dur>` (`30m`…`24h`; по умолчанию выключено) и поле конфига `schedule: { everyMinutes: number | null }`, которое меняется из UI (`PUT /api/schedule`, C-33). Сбор идёт через ту же очередь, что и добавление/удаление кошельков (C-26), поэтому одновременных сборов нет. Пропущенный по времени сбор (ноутбук спал) выполняется один раз при пробуждении, а не догоняет все пропуски.
- Сбор по расписанию никогда не включается сам: при публичном RPC каждый сбор раскрывает адрес провайдеру, это решение пользователя. В UI переключатель находится в Data health popover и на `/wallets` рядом с блоком «Who sees your addresses».
- Для тех, кто не держит `serve` запущенным: README даёт пример launchd/cron с `cli collect` (без Docker Desktop; контейнеры не нужны).
- Хранение: без ограничения по умолчанию; `--retain-days` (опц.) удаляет тела старше N дней, оставляя строки `points` (они маленькие).

### 5.2 Таблица `points`

```sql
CREATE TABLE IF NOT EXISTS points (
  snapshot_id TEXT NOT NULL,
  as_of TEXT NOT NULL,
  kind TEXT NOT NULL,            -- 'total' | 'position' | 'exposure'
  key TEXT NOT NULL,             -- '' | position id | '{axis}:{nodeId}'
  value_usd REAL, withdrawable_usd REAL, share_price REAL, apy REAL, balance REAL,
  PRIMARY KEY (snapshot_id, kind, key)
);
CREATE INDEX IF NOT EXISTS points_key_time ON points (kind, key, as_of);
```

Пишется в той же транзакции, что и снимок. Для существующих строк — однократное заполнение при открытии базы (идемпотентно). `exposure` пишет только top-10 строк каждой пересекающейся оси и все строки разбивающих — достаточно для графиков.

### 5.3 Diff (`core/diff.ts`, чистая)

```
diffSnapshots(a: Snapshot, b: Snapshot, opts?: { minUsd = 1, minShare = 0.005 }) → SnapshotDiff
```

- **Позиции**: добавленные, удалённые, изменённые. Изменение стоимости раскладывается на три части (для позиций с ценой доли; иначе только итог):

```
ΔV = (n₁ − n₀)·P₀·u₀            flow       (вводы и выводы: изменилось число долей)
   + n₁·(P₁ − P₀)·u₀            yield      (выросла или упала цена доли)
   + n₁·P₁·(u₁ − u₀)            price      (изменилась цена базового актива в $)
```

  где `n` — доли (`balanceToken`), `P` — цена доли, `u` — цена актива в USD. Сумма трёх частей равна `ΔV` точно (телескопическое разложение). Для Aave `P` — индекс дохода (§2.1), `n = balance / P`.
- **Экспозиция**: строки осей с `|Δusd| ≥ minUsd` и `|Δshare| ≥ minShare`; новые и исчезнувшие строки.
- **Структура**: новые рынки и залоги в vault, смена куратора, смена `oracleKind`, новые pending, исполненные или исчезнувшие pending.
- **Сигналы**: появились / ушли / изменилась тяжесть.
- **Выход**: изменение `withdrawableNow` по позициям.

Сортировка: по `|Δusd|` убыванию, затем по `nodeId`.

### 5.4 API (C-33, C-34)

| Маршрут | Ответ |
|---|---|
| `GET /api/timeline?days=90&positions=1` | `Timeline { points: [{ snapshotId, asOf, valueUsd, withdrawableUsd, statedApy }], positions: Record<id, [{asOf, valueUsd, withdrawableUsd, sharePrice}]>, exposure: Record<axis, Record<nodeId, [{asOf, usd}]>> }` (до 2,000 точек на ряд, прореживание до последней точки суток при большем числе) |
| `GET /api/diff?from=<id>|yesterday&to=<id>|latest` | `SnapshotDiff`; `from=yesterday` = последний снимок с `asOf ≤ to.asOf − 20h` |
| `GET /api/future?until=<IsoTime>` | `FutureView { now, future: { v, high }, diffV, diffHigh, applied[], notApplied[] }` |
| `POST /api/breakeven` | `BreakEvenResult` (§3) |
| `GET /api/schedule`, `PUT /api/schedule` | `{ everyMinutes, nextRunAt, lastRunAt }` |
| `GET /api/replays`, `GET /api/replays/:id` | список и `ReplayDataset` (§6), в demo и live одинаково (данные из `fixtures/incidents`) |

Демо (`serve --demo` и `local`): `timeline` строится из фикстуры `fixtures/demo/history/*.json` (7 синтетических дневных снимков, §10), `diff` — между ними, `future` — по демо-pending.

---

## 6. A9 — повтор инцидента Stream xUSD

### 6.1 Вердикт осуществимости

**Осуществимо, с поправкой сюжета.** Повтор собирается из бесплатных источников, но эпизод «$0.7M у MEV Capital» из PRD относится не к Ethereum, а к **Arbitrum**, и на Ethereum убыток депозитора пришёл через **sdeUSD** (Elixir), а не через xUSD напрямую. Поэтому набор содержит две площадки с противоположными уроками:

| Кейс | Сеть | Что видит депозитор | Уверенность данных |
|---|---|---|---|
| **A. Usual Boosted USDC** (куратор MEV Capital, MetaMorpho v1.0) | Ethereum (1) | Убыток **виден** в цене доли: −3.56% за час 11.11.2025 после принудительного удаления рынка sdeUSD/USDC | высокая: почасовая цена доли из Morpho GraphQL проверена 2026-12-12, блок и транзакция известны, архивный `eth_call` через `eth.drpc.org` работает |
| **B. MEV Capital USDC** (MetaMorpho v1.1) | Arbitrum (42161) | Убыток **скрыт** от цены доли: цена доли заморожена на 1.025651, `lostAssets()` ≈ всем активам vault, `withdrawable_assets = 0`; оракул xUSD/USD всё ещё отвечает ~1.2667 при рыночной цене ~$0.05–0.09 | средняя: `lostAssets()` проверен на `latest`; архивный Arbitrum RPC на исторических блоках **не проверен (UNVERIFIED)**; аллокации — из Morpho GraphQL |

Euler и Silo в повтор не входят: адреса их vault и реализованные убытки не подтверждены первоисточниками (**UNVERIFIED**), а только Morpho-адаптер у нас уже есть.

Жёсткий срок: почасовая история Nov 2025 доступна только через Morpho GraphQL, который удаляется **2027-01-31** (`removalAt` в ответах API). REST v0 хранит лишь последние 32 дня. Значит, запись набора (I2) должна пройти до конца января 2027; после этого пересобрать его можно только архивным RPC, без готовых аллокаций по часам.

### 6.2 Подтверждённые факты (источник у каждого)

Сокращения: **G** — Morpho GraphQL `https://api.morpho.org/graphql`; **R** — Morpho REST v0; **L** — DefiLlama coins; **C** — `eth_call`.

| Факт | Значение | Источник |
|---|---|---|
| Vault A | `0xd63070114470f685b75b74d60eec7c1113d33a3d`, имя « Usual Boosted USDC» (с ведущим пробелом — проверка санитайзера C-19), актив USDC, v1.0 | R `/v0/vaults-v1/1:0xd630…3a3d` (проверено 2026-12-12) |
| Владелец vault A | Safe `0x38afc3aa2c76b4ca1f8e1daba68e998e1f4782db` | R, тот же ответ |
| Рынок sdeUSD/USDC | `0x0f9563442d64ab3bd3bcb27058db0b0d4046a4c46f0acd811dacae9551d2b129`, LLTV 0.915 | G `markets(where:{collateralAssetAddress_in})` |
| Аллокация A в sdeUSD/USDC перед удалением | ≈ 2.637M USDC (TVL vault ≈ $74.4M, доля ≈ 3.5%) | G `historicalState.allocation.supplyAssets` |
| Удаление рынка | `SetWithdrawQueue`, блок 23,776,680, 2025-11-11 14:47:11 UTC, tx `0xa7bc35245a324b8e179b56ca52e8a4cb65f7cb08e582c89d9687f77d1d9f8ec5` | логи блока (researcher), публичное сообщение MEV Capital ≈ 13.11 о плохом долге ≈ 3.6% TVL ([KuCoin/TechFlow](https://www.kucoin.com/news/flash/mev-capital-ethereum-morpho-usdc-vault-no-longer-holds-elixir-assets)) |
| Цена доли A | 1.124197 (2025-11-11 15:00 UTC) → 1.084140 (16:00) | G `sharePriceNumber(interval: HOUR)` (проверено 2026-12-12) |
| Оракул рынка sdeUSD | NAV: base vault sdeUSD + RedStone «deUSD_FUNDAMENTAL»; полный адрес оракула — **UNVERIFIED** (в отчёте усечён) | C на `latest` |
| Цена sdeUSD | ≈ 1.069 до 2025-11-06 12:00 UTC, 0.0124 на 2025-11-07 00:00 | L `coins.llama.fi/chart/ethereum:0x5c5b196abe0d54485975d1ec29617d42d9198326` |
| Цена xUSD (Ethereum) | 1.262–1.267 до 2025-11-03 04:00; 1.014 (11-03 20:00); 0.904 (11-04 04:00); 0.255 (11-04 08:00); 0.164 (11-06) | L `…/chart/ethereum:0xe2fc85bfb48c4cf147921fbe110cf92ef9f26f94` |
| Vault B | `0xa60643c90a542a95026c0f1dbdb0615ff42019cf`, MetaMorpho v1.1 | R `/v0/vaults-v1/42161:…` |
| Рынок xUSD/USDC (Arbitrum) | `0x9e90aec7d768403dacc9dd0d8320307fda3f980eed4df43e3e52168a1c667709`, LLTV 0.915 | G |
| Аллокация B в xUSD | ≈ 15.0M (19–28.10) → 2.02M (31.10) → 0.627M (03.11) → 0 (с 14.11) | G дневные точки |
| `lostAssets()` B | 652,090.505076 USDC (селектор `0x21cb4b14`), `totalAssets` 652,090.505083, `withdrawable_assets` 0 | C `latest` через `arbitrum.drpc.org` (перепроверено 2026-12-12) |
| Фид оракула xUSD/USD (Arbitrum) | `0xdc0e6a4372b899b47afcb7e15f4829a94abcede9`, ответ 1.26672304 при рыночной цене ≈ $0.05–0.09 | C `latest`; L для рыночной цены (`arbitrum:0x6eaf19b2fc24552925db245f9ff613157a7dbb4c`) |
| Ранние публичные сигналы | 2025-10-28: треды Schlag и CBB (≈$170M обеспечения против ≈$530M займов) | [rekt.news/loop-contagion](https://rekt.news/loop-contagion), [Decrypt via Yahoo](https://finance.yahoo.com/news/stream-finance-stablecoin-plunges-77-160515530.html) |
| Объявление Stream и пауза выводов | вечер 03.11 по восточному времени (≈ 04.11 UTC); точное время — **UNVERIFIED** | [The Block](https://www.theblock.co/news/ecosystems/2025-11-04-stream-finance-halts-withdrawals-93-million-loss-377400) |
| Закрытие deUSD | 2025-11-06; долг Stream перед Elixir > $68M | [The Block](https://www.theblock.co/post/377961/elixir-sunsets-deusd-synthetic-stablecoin-following-stream-finance-unwinding-aims-for-full-redemptions) |
| Оценка экспозиции | ≈ $285M прямой экспозиции (Euler, Silo, Morpho, Gearbox) | [The Block](https://www.theblock.co/news/defi/2025-11-04-analysts-map-285m-in-potential-exposure-across-defi-after-stream-finances-93m-loss-377491) |
| Оценка Entropy | ≈ $700K плохого долга в MEV Capital USDC (Arbitrum) | [Arbitrum forum](https://forum.arbitrum.foundation/t/update-stream-finance-xusd-situation-and-impact-assessment/30206) |
| Блок начала окна | 23,715,079 — первый блок ≥ 2025-11-03 00:00 UTC | `coins.llama.fi/block/ethereum/1762128000` |
| Архив | `eth.drpc.org`, `rpc.mevblocker.io` отвечают архивным `eth_call` без ключа (Ethereum); publicnode — нет; лимит `eth_getLogs` drpc free — 100 блоков | пробы 2026-12-12 |

Поправки к PRD: §7 A9 и §1.2 п.15 («у Morpho около $0.7M плохого долга в vault MEV Capital») уточняются — это Arbitrum, и депозиторы его не увидели в цене доли.

### 6.3 Состав набора `fixtures/incidents/stream-xusd-2025-11/` (CC BY 4.0)

```
manifest.json      id, title, chains, vaults, окно, частота кадров, источники, rulesCommit, recordedAt, licence
rules.json         правила и сценарий (этап 0; §6.4)
registry.json      реестр «на момент t0» (только записи с источником, датированным ≤ t0)
events.json        внешние события с URL (ранние треды, объявление, закрытие deUSD, удаление рынка)
recorded.json      сырые ответы: rpc (по блоку) + http (GraphQL, DefiLlama), формат fixtures/recorded
frames/NNN.json    CollectInputs кадра (генерируются build.ts из recorded.json)
expected.json      ReplayResult, зафиксированный после первого прогона; replay:check сверяет
README.md          как пересобрать, что не проверено
```

Кадры: каждые 4 часа с 2025-10-27 00:00 по 2025-11-15 00:00 UTC (115 кадров на vault) плюс почасовые 2025-11-11 12:00–18:00 для кейса A (момент удаления рынка). Блок кадра — `coins.llama.fi/block/{chain}/{ts}` с проверкой `eth_getBlockByNumber`.

На кадр и vault записываются: `totalAssets`, `totalSupply`, `convertToAssets(1e18)` (C на блоке), очередь вывода и капы (C: `withdrawQueue(i)`, `config(id)`), аллокации (G `allocation.supplyAssets`, HOUR) с перепроверкой `position(id, vault)` Morpho Blue на блоке (C) для рынков инцидента, состояние рынков (C: `market(id)` Morpho Blue — supply, borrow; G для collateral), `price()` оракула рынка (C), рыночная цена залога (L), для v1.1 — `lostAssets()` (C). Синтетический депозитор: кошелёк `wallet:replay` с адресом-заглушкой `0x1111…1111`, на t0 покупает доли на $100,000; число долей постоянно по кадрам.

Объём: ≈ 2 vault × 121 кадр × ≈ 25 вызовов ≈ 6k `eth_call` (через Multicall3 — ≈ 250 запросов) и ≈ 50 GraphQL-запросов. Укладывается в бесплатные лимиты при паузе 200 мс; рекордер возобновляем (пропускает уже записанные ключи).

### 6.4 Правила, зафиксированные до сборки

`rules.json` коммитится на этапе 0, до первого запуска рекордера. **Зафиксировано:** коммит `43607a0a6387` (12 знаков: полный 40-символьный хэш неотличим от адреса для `check:privacy`), записан в `fixtures/incidents/stream-xusd-2025-11/manifest.json` (`rulesCommit`). Флагом для «First flag» считается сигнал с кодом из `rules.json` и тяжестью ≥ 2 (`firstFlag`); тяжести правил фазы 2: `oracle-market-divergence` — 3 при > 5%, 4 при > 50%; `vault-lost-assets` — 4. Он перечисляет коды сигналов и пороги, а также сценарий стресса. Чтобы не выдавать новое правило за давнее, каждое правило несёт `origin`:

| Правило | origin | Срабатывание в повторе (ожидание, проверяется прогоном) |
|---|---|---|
| `unknown-backing` (C-22) | `phase-1` (коммит 8985e81 и ранее) | sdeUSD и xUSD без записи в реестре на t0 → opaque. A: ≈3.5% стоимости → тяжесть 2; B: до 15M/TVL — тяжесть по доле |
| `nav-oracle-market` / `fixed-oracle-market` (C-22) | `phase-1` | A: NAV-оракул sdeUSD; B: тип оракула xUSD по реестру «на t0» — если записи нет, `unknown` и правило не срабатывает (это пропуск, он попадёт в misses) |
| `low-exit` (C-22) | `phase-1` | B: `withdrawable 0` → тяжесть 3 |
| `share-price-drop` (C-22) | `phase-1` | A: кадр 2025-11-11 16:00 → тяжесть 4 |
| `oracle-market-divergence` | `phase-2, added with knowledge of this incident` | `|oracle − market| / market > 5%` по двум независимым источникам (принцип двух источников из PRD §5.5): B — с 2025-11-03 |
| `vault-lost-assets` | `phase-2, added with knowledge of this incident` | `lostAssets / totalAssets > 0.1%` (MetaMorpho v1.1): B |
| Сценарий | `phase-1` пресет-семья `collateral-break` (C-25): крупнейший залог без записи реестра с fixed/NAV-оракулом, −80%, `oracleFollows: "auto"` | считается на каждом кадре; результат — тройка убытка депозитора |

Правила с `origin: phase-2…` в UI повтора помечаются «added after this incident was known», и «First flag» считается дважды — только по правилам `phase-1` и по всем. Так видно, что поймали бы правила, существовавшие до повтора.

### 6.5 Выход `runReplay` (C-37)

```ts
type ReplayResult = {
  datasetId: string; rulesCommit: string;
  frames: { t: IsoTime; blocks: Record<string, number>; snapshot: Snapshot; stress: StressResult | null }[];
  firstFlags: { code: string; origin: "phase-1" | "phase-2"; t: IsoTime; severity: number; vault: string }[];
  outcome: { vault: string; t: IsoTime; lossShare: Range; source: FactId }[];   // фактический убыток депозитора
  leadTime: { vault: string; phase1Hours: number | null; allHours: number | null }[]; // от первого флага до outcome
  misses: { text: string; why: string; source?: string }[];
};
```

`outcome` для A — падение цены доли на кадре удаления (`share price 1.124197 → 1.084140`, −3.56%); для B — `lostAssets / totalAssets` на последнем кадре, а не цена доли.

### 6.6 Что повтор обязан показать как пропуск (`misses`, черновик; итог — после прогона)

- Реестр на t0 не знал, что sdeUSD → deUSD → займы Stream; инструмент видел «неизвестное обеспечение», а не «xUSD». Связь с Stream в повторе не выводится.
- Ранние предупреждения 28.10 были вне цепи (треды аналитиков); инструмент их не читает.
- Для B тип оракула xUSD без записи реестра — `unknown`; правило фиксированного оракула не срабатывает до появления второго источника цены.
- Euler, Silo, Plasma, Sonic не покрыты.
- Стресс-сценарий `−80%` для A даёт оценку по формуле рынка; фактический убыток A случился через принудительное удаление рынка (не через социализацию плохого долга в рынке), и это расхождение механизма показывается рядом с числом.

### 6.7 Запасной план

1. Если архивный Arbitrum RPC без ключа не отвечает на исторических блоках — кейс B собирается из Morpho GraphQL (аллокации, цена доли по дням) и `lostAssets()` только на последнем кадре с пометкой `confidence: estimate`; кейс A остаётся полным.
2. Если до 2027-01-31 запись GraphQL не сделана — повтор только кейса A из архивного `eth_call` по блокам (аллокации из `position(id, vault)` Morpho Blue по списку рынков очереди вывода, который читается из vault на каждом блоке).
3. Схема: Arbitrum (42161) добавляется в `ChainIdSchema` только для наборов повтора (C-37): живой сбор, discovery и RPC-переменные его не используют; `ChainId` в UI подписывается «Arbitrum». Адреса набора вносятся в `fixtures/allowlist-addresses.txt` с источниками.

---

## 7. Хвосты фазы 1

| # | Задача | Решение | Поток |
|---|---|---|---|
| T1 | Заголовок `bound` не виден в демо | Новый демо-пресет `cbbtc-drop-20` (`asset_price` cbBTC-demo, `dropPct 0.2`, `oracleFollows: "auto"`, family `collateral-drop`). Прогон ядра 2026-12-12: `resultKind: "bound"`, `totalLossUsd { v 0, low 0, high 1,139.53 }`. Верх идёт от рынка cbBTC/USDC Steakhouse в профиле at-LLTV; пул Aave при `d = 0.08` даёт 0 и в центре, и сверху. | этап 0 (фикстура) + web (e2e) |
| T2 | Заголовок `not-modelled` не виден в демо | Демо-пресет `aave-oracle-freeze` (`oracle_failure` на оракуле Aave демо, family `oracle-failure`). Прогон ядра: `resultKind: "not-modelled"`, `totalLossUsd 0/0/0`, `notModelledUsd 30,000` (коды `pooled-oracle` ×2, `exit-order`). | этап 0 + web |
| T3 | Выход Maple | `core/exit.ts`: если площадка ERC-4626 имеет `exit: "queue"` в `registry/venues.yaml` (C-35 прокидывает его в `VenueInput.exitMechanism`), горизонт `now` получает механизм `queue` и `maxWithdraw`, а `24h/7d/30d` — `usd.v = null`, `mechanism: "queue"`, note «Queue length is not read yet». Сигнал `low-exit` для `queue` получает текст про очередь, а не «0% withdrawable». Лестница Fluid: `limit-expansion` из Fluid REST (`withdrawable` now; `withdrawalLimit` и `expandPercent/expandDuration` дают `24h`: `min(value, withdrawable + expandPercent/1e4 × supply × min(1, 86400/expandDuration))`, с `confidence: estimate`). | engine |
| T4 | Ложная приватность RPC | `RpcSource` получает `publicHost: boolean` (C-32): сервер сравнивает хост из env со списком известных публичных эндпоинтов (`*.publicnode.com`, `cloudflare-eth.com`, `eth.llamarpc.com`, `rpc.ankr.com` без ключа в пути, `mainnet.base.org`, `1rpc.io`). При `publicHost` UI показывает «public endpoint (set by you)» с той же амбровой «!», что и для fallback. | engine + web |
| T5 | Настройка RPC-ключей | Ключи только в env (без изменений). `RpcSource` добавляет `archive: boolean | null` (результат пробы последнего сбора, §2.2) и `envVar`. `/wallets` → панель «RPC endpoints» с инструкцией по сети: имя переменной, пример `export LOOKTHROUGH_RPC_1="https://…"`, где взять ключ (свой узел, любой провайдер с архивом), что даёт архив (реализованная доходность без истории, повтор на своих данных), и что UI никогда не принимает ключ в форму. Кнопка «Copy command». Тексты — §9.6. | web (+ engine поле) |
| T6 | Signals у Fluid «—» | Проверить: `unmapped-venue` должен нести `positionIds` позиции площадки (C-22). Если несёт — web считает только risk-категорию в колонке; колонка показывает risk-счётчик и отдельный нейтральный глиф coverage. Тест: живой-подобная фикстура `owner-shaped` в core и `redesign.test.ts` в web. | engine (проверка) + web |
| T7 | Lido stETH «APY —» | Реестр: `stETH` получает `yield: rebasing` и `llamaPoolId`; A8 читает `getPooledEthByShares`. | engine |
| T8 | P-W2 (факты стресса) | Не делаем в фазе 2: break-even и future используют inline-провенанс `kind: "stress"`, как убытки. Остаётся DEFERRED. | — |
| T9 | Простые ERC-20 без дохода | `apy.kind: "none"` → UI пишет «no yield» вместо «—», и такие позиции не уменьшают `apyCoverageShare` (знаменатель — только доходные позиции, C-36). | engine + web |

---

## 8. Изменения контракта (предлагаемые записи C-27…C-37)

Все поля аддитивные и опциональные в схеме (старые снимки в SQLite продолжают валидироваться), движок пишет их всегда. Этап 0 вносит их в `packages/schema` и `docs/contract-changes.md` до запуска потоков.

| ID | Изменение | Файлы схемы |
|---|---|---|
| **C-27** | `Position.apy` += `realized7d: Num | null`, `realized30d: Num | null`, `realizedSource: "history" | "morpho-rest" | "archive" | null`, `kind: "yield" | "none" | "unknown"`, `withRewards: Num | null`. `PositionInput.apy` — те же поля. `RegistryVenue` += `llamaPoolId?: string` (UUID), `yieldSource?: "fluid" | "maple" | "llama"`; `RegistryAsset` += `yield?: "rebasing"`, `llamaPoolId?`. | `position.ts`, `inputs.ts`, `registry.ts` |
| **C-28** | `PendingInput` и `PendingChange` += `effect?: PendingEffect` (§4.1), `revocable?: boolean`. | `position.ts`, `inputs.ts` |
| **C-29** | `Snapshot` += `projected?: { baseId: string; until: IsoTime; variant: "v" | "high"; applied: FactId[]; notApplied: FactId[]; assumptions: string[] }`. Валидатор: у `projected` снимка все `Fact.asOf` = `asOf` базы. | `snapshot.ts`, `invariants.ts` |
| **C-30** | `Snapshot` += `reference?: { usd: Record<chainIdString, Num> }`; `CollectInputs` += то же. | `snapshot.ts`, `inputs.ts` |
| **C-31** | `RpcError.kind` += `"no-archive"`; `SourceHealth` для архивной пробы: `id: archive:{chainId}`. | `snapshot.ts` (SourceHealth), adapters |
| **C-32** | `RpcSource` += `publicHost: boolean`, `archive: boolean | null`. | `api.ts` |
| **C-33** | API: `GET /api/timeline` → `TimelineResponse`; `GET /api/diff` → `SnapshotDiff`; `GET|PUT /api/schedule` → `Schedule`. Новые коды ошибок: `not_enough_history`. `SnapshotListResponse` без изменений. | `api.ts`, новый `history.ts` |
| **C-34** | API: `GET /api/future?until=` → `FutureView`; `POST /api/breakeven` → `BreakEvenResult`. Схемы `BreakEvenRequest { snapshotId, scenario: StressRequest, positionIds?, months: number[] (1..36, ≤ 3), includeRewards?: boolean }`, `BreakEvenResult { rows: [{ positionId, apyUsed: Num-like {v, basis}, apyRef, premium, lgd: Range, monthsOfYield: Range | null, breakEvenYears: { v, high } | null, thresholds: [{ months, v: number | null, high: number | null }], reason: string | null }] }`. Web-клиент: `StressClient.breakEven(req)`; `LocalStressClient` считает в воркере. | `stress.ts`, `api.ts` |
| **C-35** | `VenueInput` += `exitMechanism?: "instant" | "queue" | "limit-expansion"`, `exitLimits?: { withdrawableUsd: Num; limitUsd: Num; expandShare: Num; expandSeconds: Num }` (Fluid). | `inputs.ts` |
| **C-36** | `totals.apyCoverageShare` — знаменатель только позиции с `apy.kind ≠ "none"`; `totals.realizedApy?: Num` (взвешенный по позициям с известной органикой) и `totals.realizedCoverageShare?`. **Меняет смысл** `apyCoverageShare` (было: доля всей стоимости). | `snapshot.ts` |
| **C-37** | Повтор: `ReplayDataset`, `ReplayFrame`, `ReplayRules` (правило несёт `origin: "phase-1" \| "phase-2"`), `ReplayResult` (§6.5); `API_ROUTES.replays`, `replayById`. `ChainIdSchema` += `42161` (только наборы повтора). `VenueInput` += `lostAssetsUsd?: Num` (MetaMorpho v1.1); `CollectInputs` += `marketPrices?: Record<"{chainId}:{address}", Num>` (второй, рыночный источник цены). Правила `oracle-market-divergence` и `vault-lost-assets` в фазе 2 вычисляются только в `core/replay-rules.ts`; перенос в живые сигналы — отдельной записью после фазы 2. | новый `replay.ts`, `api.ts`, `primitives.ts`, `inputs.ts` |

Новые `Signal.code`: `yield-gap`, `negative-yield`, `yield-source-mismatch` (§2.4), `projected-exposure` (risk, 2; 3 при росте экспозиции на fixed/NAV-оракул или unknown-backing залог больше чем на 5% портфеля в будущем `high`). Новые `Flag`: нет (будущий граф помечается на уровне снимка).

---

## 9. UI по экранам

Общие правила redesign.md (§1.2, §3, §4, §5) действуют. Новые числа — только через `Figure`; новые метрики — с `HelpTip` и темой в `help/topics.ts` (тест покрытия тем уже есть). Тексты UI — английские.

### 9.1 Навигация

Primary nav: Overview · Exposure · Stress · Positions · **Changes** ── Wallets. ~~Отдельный пункт **Replay** не добавляется в nav живого режима~~ — **решение владельца (§12.1): Replay стоит в nav после Changes и в демо, и в live.** В демо-баннере и на `/help` остаётся ссылка «See the xUSD replay →». Маршруты: `/changes` (`?from=yesterday|<id>&tab=since|ahead`), `/replay`, `/replay/:id` (`?t=<frameIndex>`).

### 9.2 Overview

- **Hero, Stated APY → «Yield»**: первая строка — органика, если известна хотя бы для 50% доходной стоимости: «3.1% realised (30 days)»; под ней «stated 3.4% · on 61% of value». Иначе как сейчас. Help `yield-realised`.
- **Новая панель «Since yesterday»** (12 колонок, под hero, только live с ≥ 2 снимками за 20 ч+): одна строка-ответ («+$42 since yesterday: +$9 yield, +$33 price, no deposits or withdrawals») + до трёх строк изменений (exposure / structure / signals) + «All changes →» на `/changes`. Если истории нет: «History starts with your second snapshot. Turn on scheduled refresh to see changes day to day. [Turn on]».
- **Спарклайн итога** справа в hero (120×28 px, 30 дней, без осей; клик → `/changes`). Только при ≥ 3 точках.
- **Worst standard scenarios**: у каждой строки добавляется «= N months of yield» (из break-even портфеля: `loss / (Σ V_i APY_i / 12)`), ink, `text-2`.

### 9.3 Position

- Header APY-ячейка: «Realised 30d 3.2%» (главное число) · «stated 3.4% (base 3.4% + rewards 0.0%)». Ячейка share price получает спарклайн 30 дней.
- **Новая панель «Yield» (8 колонок, под «Can I leave?»)**: таблица `Window | Realised | Source`: 7 days, 30 days, since first snapshot; строка `Stated (source)`; строка `Rewards (not in share price)`. Строка-ответ над таблицей: «Over 30 days the vault paid 3.2% a year after fees; it states 3.4%.» или «It states 9.8% but paid 4.1% over 30 days.» (тот же порог, что `yield-gap`). График цены доли и стоимости (две линии не на одной оси: стоимость — область, цена доли — линия на правой шкале, по redesign §5 токенам); диапазон 7d / 30d / all.
- **Новая панель «Is the extra yield worth it?» (A3)**: селект сценария (пресеты портфеля, которые задевают позицию), сегмент `N = 3 / 6 / 12 months`. Три строки:
  - «This scenario costs **47 months** of this position's yield (up to 68).»
  - «The premium over Aave USDC (2.6 pp) pays for it only if it happens less often than **once every 10.6 years** (15.4 in the worst case).»
  - «A drop of **31%** in yUSD-demo costs more than 12 months of yield (**8.5%** in the worst case).»
  Пустые состояния — тексты из §3.1. Под строками: «This is not a probability. Lookthrough does not estimate how likely the scenario is.»
- **Pending changes** → становится «Pending changes and what they do»: к каждому элементу добавляется эффект («Your exposure to yUSD-demo can become up to $15,000 (now $8,000)») и ссылка «See the future map →» (`/changes?tab=ahead`).

### 9.4 Changes (`/changes`, новый)

Две вкладки (segmented): **Since** (по умолчанию) и **Ahead**.

```
Changes                                                         [?]
What moved since yesterday, and what is already scheduled.
[ Since yesterday ▾ ]   (Since | Ahead)

┌ Value over time (12) ─────────────────────────────────── [?] ┐
│ area: total value · line: withdrawable now · 7d/30d/90d/all    │
│ hover: date, both values; markers on snapshots with new signals│
└────────────────────────────────────────────────────────────────┘
┌ What changed (8) ──────────────────────── [?]┐┌ Where it went (4) [?]┐
│ +$42 since 11 Dec 06:00                       ││ yield     +$9        │
│ ▲ New market in Sky USDT Savings: …           ││ price     +$33       │
│ ● Exposure to sUSDS +$410 (+1.3 pp)           ││ flows     $0         │
│ ● Signal resolved: low exit, Maple            ││ waterfall bar        │
└───────────────────────────────────────────────┘└──────────────────────┘
┌ Exposure over time (12) ─ axis select ──────────────────── [?] ┐
│ small multiples: top 5 rows of the axis, shared y scale         │
└──────────────────────────────────────────────────────────────────┘
```

- Вкладка **Ahead**: панель «Scheduled changes» — таймлайн pending по дате (`in 3 days`, `in 6 days`), каждая со строкой эффекта; панель «Your exposure after them» — таблица строк осей `now → exact → up to` (только изменившиеся), диаграмма «до/после» по оси collateral (две полосы одной шкалы, вторая с штриховкой для части `high`); кнопка «Stress the future» → `/stress?snapshot=future&until=…`. Пусто: «Nothing is scheduled in your vaults. Aave, Fluid and Maple have no timelocked actions Lookthrough reads.»
- Графики — собственный SVG на `d3-shape`/`d3-scale` (без новых зависимостей), правила dataviz из design-direction (одна шкала, подписи прямо на линиях, без легенды при ≤ 2 рядах, `prefers-reduced-motion`).
- 1024: «What changed» и «Where it went» — 8/4 → 12/12 стопкой; 390: всё в колонку, графики 100% ширины, 160 px высоты, small multiples — по одному в строку.
- Демо: история из `fixtures/demo/history` (7 дней), бейдж «Demo history».

### 9.5 Replay (`/replay/:id`)

```
Stream xUSD, November 2025                                      [?]
[ Usual Boosted USDC · Ethereum | MEV Capital USDC · Arbitrum ]
What a depositor in this vault would have seen, every 4 hours.
Rules were fixed on <date> in commit <hash>, before the data was collected. [?]

┌ Timeline scrubber (12) ───────────────────────────────────────────┐
│ ◀ ▶  Oct 28 ── Oct 31 ── Nov 3 ── Nov 4 ── Nov 6 ── Nov 10          │
│ markers: first flag ▲ · public announcement ● · loss realised ✕    │
└──────────────────────────────────────────────────────────────────────┘
┌ What Lookthrough showed at this moment (8) ──┐┌ Your $100,000 (4) ──┐
│ status, signals of the frame (risk first)     ││ value, share price  │
│ exposure map of the synthetic portfolio       ││ withdrawable now    │
└───────────────────────────────────────────────┘└─────────────────────┘
┌ Scenario run with the pre-registered rules (12) ───────────────────┐
│ collateral-break −80% (pre-registered): headline §3.4.4 + loss path │
└──────────────────────────────────────────────────────────────────────┘
┌ What it would have missed (12) ────────────────────────────────────┐
│ list from ReplayResult.misses, always visible                       │
└──────────────────────────────────────────────────────────────────────┘
Sources: N recorded responses · dataset licence CC BY 4.0 · Rebuild: pnpm replay:check <id>
```

- Scrubber управляется клавиатурой (←/→, Home/End), `?t=` в URL. Анимация волны стресса — только на кадре шока, как в Stress Lab.
- Сравнение «Lookthrough vs реальность»: под scrubber строка вида «First flag (phase-1 rules): <date> · Public announcement: Nov 4 · Loss realised: Nov 11, 16:00 UTC» — все даты берутся из `ReplayResult` и `events.json` с источниками; в спецификации даты первого флага не предсказываются, их даёт прогон. Для кейса B вместо «Loss realised» — «Loss hidden from the share price: $652,090 owed, $0 withdrawable».
- 390: scrubber горизонтальный со свайпом; панели в колонку.

### 9.6 Help-копия (новые темы `help/topics.ts`)

Формат как redesign §4.2: **Title** `id` — What · How · Use · Keep in mind.

**Realised yield** `yield-realised`
- What: What the position actually earned, from the growth of its share price, after the vault's fees.
- How: `(price now ÷ price then)^(1 year ÷ window) − 1`. The past price comes from your own snapshots, Morpho's daily history, or an archive read of the chain, in that order.
- Use: Compare it with the stated APY. A vault that states much more than it pays is worth a closer look.
- Keep in mind: Past yield is not a forecast. Rewards paid in other tokens are not in the share price and are shown separately. A window shorter than 80% of its length is not shown.

**Stated APY** `yield-stated`
- What: The yield the protocol or DefiLlama reports for this venue now.
- How: Aave from its on-chain rate; Fluid and Maple from their own APIs; others from the DefiLlama pool linked in the registry.
- Use: A quick read of what the venue promises today.
- Keep in mind: It is a current rate, not what you earned. A registry link to the wrong DefiLlama pool is caught by comparing TVLs; a mismatch is flagged.

**Rewards** `yield-rewards`
- What: Extra yield paid in incentive tokens, outside the share price.
- How: Taken from the reporting source (`apyReward`). Lookthrough does not check that the tokens were paid or what they are worth.
- Use: Treat it as a bonus that can stop at any time.
- Keep in mind: Always an estimate.

**Yield gap** `signal-yield-gap`
- What: The venue states clearly more than it paid you over 30 days.
- How: Flagged when stated − realised is more than 1 percentage point and more than 30% of the stated rate.
- Use: Check whether rewards, a recent rate change or a loss explain it.
- Keep in mind: A rate that just rose also triggers it for a while.

**Months of yield** `breakeven-months`
- What: How many months of this position's yield a scenario would wipe out.
- How: scenario loss ÷ (value × APY ÷ 12). APY is the realised 30-day rate when known, otherwise the stated rate.
- Use: A way to compare a loss with what the position pays you.
- Keep in mind: Rewards are left out unless you include them.

**Break-even frequency** `breakeven-years`
- What: How rare a scenario must be for the extra yield over a reference rate to pay for it.
- How: loss share in the scenario ÷ (APY − reference APY). The reference is Aave v3 USDC on the same chain unless you set another.
- Use: "Once every 10.6 years" means the premium covers this loss only if it happens less often than that.
- Keep in mind: This is a requirement, not a probability. Lookthrough never estimates how likely an event is.

**Shock threshold** `breakeven-threshold`
- What: The smallest shock of this kind that costs more than N months of yield.
- How: The scenario is re-run at increasing strength until the loss passes N months of yield; the step is refined by bisection.
- Use: Read it as distance to pain: "a 31% drop costs a year of yield".
- Keep in mind: The worst-case threshold is often much lower, because a frozen oracle can let a market be drained.

**Reference rate** `apy-reference`
- What: The rate you could earn with little extra risk, used to measure a premium.
- How: Aave v3 USDC supply APY on the same chain, read with every snapshot; can be overridden in the config.
- Use: Change it if your own baseline is different.

**Since yesterday** `changes-since`
- What: What changed between the latest snapshot and the last one at least 20 hours older.
- How: Value change = flows (shares in or out) + yield (share price) + price (the asset's dollar price); the three parts add up exactly.
- Use: Spot a change you did not make: a new market in a vault, a new collateral, a signal that appeared.
- Keep in mind: Only as good as your snapshot schedule.

**Scheduled changes** `changes-ahead`
- What: Actions a vault's curator has queued behind a timelock, and what they would do to your exposure.
- How: Each change is applied to the current data. Cap cuts and removals are exact. A raised cap only allows more: the map shows the most it could hold.
- Use: "Can become up to $15,000" is the ceiling on what this change lets the vault put there.
- Keep in mind: A guardian can revoke a change; the allocator can move money within current caps at any time.

**Scheduled refresh** `schedule`
- What: Lets the local server take a snapshot on its own every few hours.
- How: Runs only while `serve` runs, through the same queue as manual refresh.
- Use: Needed for realised yield from your own history and for "Since yesterday".
- Keep in mind: Each refresh sends your addresses to your RPC provider and to Morpho's API.

**RPC endpoints** `rpc-setup`
- What: Where Lookthrough reads each chain.
- How: Set `LOOKTHROUGH_RPC_1` (Ethereum) or `LOOKTHROUGH_RPC_8453` (Base) in the environment of the server, then restart it. Keys are never entered in the app and never stored by it.
- Use: Your own endpoint keeps your addresses away from public providers. An archive endpoint also enables realised yield before you have history.
- Keep in mind: A public endpoint set in the variable is still public; the app says so.

**Incident replay** `replay`
- What: The engine run on recorded historical data around a real incident, with rules fixed before the data was collected.
- How: Each frame is a snapshot rebuilt from recorded chain and API answers; signals and the scenario use the same code as your portfolio.
- Use: See when a depositor would have been warned, and what the tool would have missed.
- Keep in mind: The depositor is synthetic ($100,000). The registry is limited to what was public before the incident.

**Pre-registered rules** `replay-rules`
- What: The thresholds and scenario of the replay, committed before the dataset was built.
- How: The dataset manifest records the rules' commit; `pnpm replay:check` verifies it is an ancestor of the dataset commit.
- Use: Evidence the replay was not tuned after the fact.

---

## 10. Фикстуры и тесты

### 10.1 Новые фикстуры

| Путь | Владелец | Содержимое |
|---|---|---|
| `fixtures/demo/presets.json` (+2) и `fixtures/demo/stress/{cbbtc-drop-20,aave-oracle-freeze}.json` | этап 0, пересчёт ядром | §7 T1–T2 |
| `fixtures/demo/inputs.json` | этап 0 | `effect` у демо-pending (`supply-cap` 40M → 60M); `reference.usd["1"] = 0.045`, `["8453"] = 0.045`; `apy.realized30d` у steakhouse 0.049 и hightide 0.071 (синтетика, чтобы `yield-gap` сработал на Hightide: 0.118 − 0.071 = 0.047 > max(0.01, 0.035)) |
| `fixtures/demo/history/day-{1..7}.json` | этап 0 | 7 синтетических снимков (`asOf` 2026-11-25…12-01), построенных ядром из `inputs.json` с детерминированными правками: рост цены доли по заявленным ставкам, ввод $2,000 в steakhouse на день 4, появление pending на день 6 |
| `fixtures/demo/breakeven/yusd-collapse.json` | ядро | §3.3 |
| `fixtures/demo/future/{v,high}.json`, `future/diff-high.json` | ядро | §4.3 |
| `fixtures/recorded/yield.json` | engine | Morpho `state/history` (Steakhouse USDC, Hyperithm V2), Fluid tokens, Maple poolV2, DefiLlama chart + урезанный `/pools`, архивная ошибка `-32602` |
| `fixtures/incidents/<id>/**` | incident-data | §6 |

`fixtures-check` расширяется: пересчитывает `breakeven`, `future`, `history` и стресс новых пресетов из `inputs.json`, сравнивает с допуском (0.01 USD, 1e-4 для долей и порогов).

### 10.2 Тесты по слоям

| Слой | Что |
|---|---|
| schema | новые схемы валидируют демо-фикстуры; инвариант `projected`; старый снимок без новых полей валидируется |
| core | `realizedApy` (§2.5); `diffSnapshots`: разложение `flow + yield + price = ΔV` (property, 1e-9), симметрия `diff(a,a)` пуст; `projectInputs`: уменьшение капа точное, рост — граница, сумма аллокаций = TVL (property), `v ≤ high` по каждой строке оси; `breakEven`: эталон §3.3, монотонность порога по `N`, все пустые состояния; `replay`: детерминизм (два прогона — побайтно одинаковы), purity-тест покрывает новые файлы |
| adapters | `yield.json`, Maple масштаб, DefiLlama сверка TVL, `no-archive`, `effect` pending из записанных allocations V1/V2, Fluid `exitLimits` |
| server | `timeline`, `diff`, `future`, `breakeven`, `schedule` (таймер с поддельными часами; пропуск сна — один сбор), `points` заполняются при записи и при миграции, guard для `PUT /api/schedule`; demo отвечает из фикстур |
| web unit | клиенты (local/fixture/http) для новых методов; форматирование «once every 10.6 years», «up to $15,000»; темы help покрыты |
| web e2e | (1) Stress Lab `cbbtc-drop-20` → заголовок «$0 – $1,140» в ink и строка bound; (2) `aave-oracle-freeze` → «Not modelled» и «$30,000 of your portfolio is exposed»; (3) Position Hightide → «47 months», «once every 10.6 years», «31%» (базис `realized30d`, §3.3); (4) `/changes` Since → «Where it went» суммируется; Ahead → «can become up to $15,000»; (5) `/replay/<id>` → scrubber, «First flag», блок «What it would have missed»; (6) `/wallets` → публичный хост из env помечен «public endpoint (set by you)» (mocked API); все — в `local`, `fixture` (кроме точных ползунков) и `http` |

---

## 11. План работ

### 11.1 Этап 0 — заморозка контракта (оркестратор, до запуска потоков)

1. Записи C-27…C-37 в `docs/contract-changes.md` (статус PROPOSED → ACCEPTED оркестратором).
2. `packages/schema`: поля и схемы §8, новые файлы `history.ts`, `replay.ts`; экспорт JSON Schema.
3. `fixtures/demo`: новые пресеты и пустые заготовки фикстур §10.1 с числами из §3.3, §4.3, §7 (ручной расчёт — контрольный; ядро потом перезаписывает через `fixtures-check --write`, расхождение решается по формулам этого документа).
4. `fixtures/incidents/README.md` и `LICENSE` (CC BY 4.0), `fixtures/incidents/<id>/rules.json` — **правила повтора фиксируются этим коммитом** (§6.4); хэш коммита этапа 0 записывается в спецификацию набора.
5. Добавить в `fixtures/allowlist-addresses.txt` (с источником из §6.2) все публичные адреса этого документа: vault A и его Safe, vault B, рынки инцидента, токены xUSD (Ethereum, Arbitrum) и sdeUSD, фид оракула xUSD/USD. Пока они не внесены, `pnpm check:privacy` падает на `docs/phase2-spec.md` — это ожидаемо и закрывается этим шагом, а не сокращением адресов.
6. Пустые модули с сигнатурами: `core/src/{yield,breakeven,future,diff,replay}.ts`, `apps/web/src/routes/{ChangesPage,ReplayPage}.tsx` (заглушки), чтобы `pnpm -r typecheck` проходил.

Приёмка этапа 0: `pnpm install --frozen-lockfile && pnpm typecheck && pnpm lint && pnpm check:privacy && pnpm --filter @lookthrough/schema test`.

### 11.2 Владение файлами

| Путь | engine | incident-data | web |
|---|---|---|---|
| `packages/schema/**`, `fixtures/demo/**` (кроме перезаписи `fixtures-check --write`) | чтение | чтение | чтение |
| `packages/core/src/{yield,breakeven,future,diff,exit,graph,presets}.ts` и тесты | **владелец** | чтение | — |
| `packages/core/src/replay.ts`, `packages/core/test/replay*.test.ts` | чтение | **владелец** | — |
| `packages/adapters/**`, `registry/**`, `fixtures/recorded/**` | **владелец** | чтение | — |
| `apps/server/**` | **владелец** (включая маршруты `replays`, которые просто отдают файлы) | — | — |
| `scripts/fixtures-check.mjs` | **владелец** | — | — |
| `scripts/incidents/**`, `fixtures/incidents/**`, `packages/core/src/replay-rules.ts`, корневой скрипт `replay:check` | — | **владелец** | — |
| `apps/web/**` | — | — | **владелец** |

Единственная общая точка — схема, замороженная на этапе 0. `replay.ts` в core пишет incident-data: он использует только публичные функции ядра (`buildSnapshot`, `runStress`, `buildSignals`), которые engine не меняет по сигнатуре (правило: сигнатуры экспортов `core/index.ts` неизменны в фазе 2, только добавления).

### 11.3 Поток engine

| ID | Задача | Приёмка |
|---|---|---|
| E1 | A8 ядро: `realizedApy`, выбор источника, `apy.kind`, `totals.realizedApy`, C-36 | тесты §2.5; демо: `realized30d` hightide → сигнал `yield-gap` тяжести 2 |
| E2 | A8 адаптеры: Morpho `state/history`, Fluid REST, Maple GraphQL, DefiLlama (`/pools` с кэшем, `chart`), Aave `getReserveNormalizedIncome`, Lido `getPooledEthByShares`, архивная проба и поиск блока по времени, `reference.usd`; реестр `llamaPoolId` для известных площадок (каждый — с URL-источником и `reviewedAt`) | контрактные тесты на `fixtures/recorded/yield.json` без сети; живой прогон владельца: у Fluid, Maple, Sky USDT Savings APY не «—» |
| E3 | A3: `breakEven` (§3), `POST /api/breakeven` | эталон §3.3 (1e-4); пустые состояния; < 200 мс на демо в Node |
| E4 | A7: `effect` в адаптере Morpho (V1, V2), `projectInputs`, `inputs_json` в store, `GET /api/future` | эталон §4.3; property-тесты; живые pending Morpho V2 владельца (если есть) — описания совпадают с прежними |
| E5 | История: планировщик, `points` + миграция, `diffSnapshots`, `timeline`, `diff`, `schedule`; демо-история | тесты сервера с поддельными часами; разложение ΔV точно |
| E6 | Хвосты: T3 (выход Maple/Fluid), T4/T5 поля `RpcSource`, T6 проверка `positionIds`, T7, T9 | сигнал Maple говорит про очередь; `publicHost: true` для publicnode из env |
| E7 | `fixtures-check` для новых фикстур, `--write` перегенерирует их | `pnpm fixtures:check` зелёный |

Команды приёмки engine:

```bash
pnpm install --frozen-lockfile
pnpm typecheck && pnpm lint
pnpm --filter @lookthrough/schema test
pnpm --filter @lookthrough/core test
pnpm --filter @lookthrough/adapters test
pnpm --filter @lookthrough/server test
pnpm fixtures:check
pnpm check:privacy
pnpm --filter @lookthrough/server exec tsx src/cli.ts serve --demo --port 8789 &
curl -sf http://127.0.0.1:8789/api/timeline | head -c 200
curl -sf 'http://127.0.0.1:8789/api/diff?from=yesterday&to=latest' | head -c 200
curl -sf 'http://127.0.0.1:8789/api/future?until=2026-12-31T00:00:00Z' | head -c 200
curl -sf -X POST http://127.0.0.1:8789/api/breakeven -H 'content-type: application/json' \
  -d '{"snapshotId":"latest","scenario":{"snapshotId":"latest","shocks":[{"type":"asset_price","assetId":"asset:1:0x3333333333333333333333333333333333333333","dropPct":0.8,"oracleFollows":"auto"}]},"months":[12]}'
kill %1
```

(Порт 8789, чтобы не задеть работающие у владельца 8787, 5173 и 4317.)

### 11.4 Поток incident-data

| ID | Задача | Приёмка |
|---|---|---|
| I1 | Подтвердить по первоисточникам площадки, адреса и окна блоков (§6.2), записать в `fixtures/incidents/<id>/manifest.json` с URL на каждое утверждение; всё, что не подтверждено, — `verified: false` и не используется в расчёте | каждый адрес в `fixtures/allowlist-addresses.txt` с источником; `pnpm check:privacy` |
| I2 | Рекордер `scripts/incidents/record.ts`: архивные `eth_call` (RPC из `LOOKTHROUGH_ARCHIVE_RPC_<chain>`, только env) и Morpho GraphQL/REST, DefiLlama; пишет `recorded.json` в формате `fixtures/recorded` (replay через `replayRequest`/`replayFetch`) | повторный запуск без сети (`--offline`) даёт побайтно тот же `frames/*.json` |
| I3 | Сборщик кадров `scripts/incidents/build.ts`: из записей — `CollectInputs` на каждый кадр (синтетический кошелёк `0x1111…1111`, депозит $100,000 на t0), реестр «на момент t0» (`registry.json` набора) | `CollectInputsSchema` валиден для каждого кадра |
| I4 | `core/replay.ts`: `runReplay(dataset, rules) → ReplayResult` (кадры → `buildSnapshot` → сигналы → сценарий из `rules` → первые срабатывания, пропуски) | детерминизм; purity; эталонные даты первого флага записаны в `expected.json` и проверяются |
| I5 | `pnpm replay:check <id>`: схема, детерминизм, хэш правил (коммит `rules.json` — предок коммита набора, `git merge-base --is-ancestor`), сверка `expected.json`; добавить в корневой `package.json` | зелёный на чистом клоне без сети |
| I6 | Текст «What it would have missed» и события с источниками (`events.json`) | каждый пункт со ссылкой; ни одного числа без источника или расчёта |

Команды приёмки incident-data:

```bash
pnpm install --frozen-lockfile
pnpm typecheck && pnpm lint
pnpm --filter @lookthrough/core test -- replay
pnpm replay:check stream-xusd-2025-11
pnpm check:privacy
# только у владельца, с архивным RPC в env, вне CI:
LOOKTHROUGH_ARCHIVE_RPC_1=… node --experimental-strip-types scripts/incidents/record.ts stream-xusd-2025-11
```

### 11.5 Поток web

| ID | Задача | Приёмка |
|---|---|---|
| W1 | Клиенты данных: `timeline`, `diff`, `future`, `breakEven`, `schedule`, `replays` в `local` (фикстуры + воркер), `fixture`, `http`; zod-валидация | unit-тесты клиентов |
| W2 | Overview: Yield в hero, «Since yesterday», спарклайн, «months of yield» у сценариев | e2e (4) частично |
| W3 | Position: панели Yield и «Is the extra yield worth it?», эффект pending | e2e (3) |
| W4 | `/changes` (Since, Ahead) с графиками | e2e (4); 1440/1024/390 без горизонтальной прокрутки; обе темы |
| W5 | `/replay`, `/replay/:id` на демо-наборе из `fixtures/incidents` (до готовности incident-data — на синтетической заглушке `fixtures/incidents/_example/` из этапа 0) | e2e (5) |
| W6 | Хвосты: заголовки bound/not-modelled (e2e 1–2), RPC-панель и честная метка (T4, T5), колонка Signals (T6), «no yield» (T9) | e2e (1), (2), (6) |
| W7 | Help-темы §9.6; покрытие тестом `help-topics` | `pnpm --filter @lookthrough/web test` |

Команды приёмки web:

```bash
pnpm install --frozen-lockfile
pnpm typecheck && pnpm lint
pnpm --filter @lookthrough/web test
pnpm --filter @lookthrough/web build
pnpm --filter @lookthrough/web e2e
pnpm --filter @lookthrough/web e2e:fixture
pnpm --filter @lookthrough/web e2e:http
pnpm check:privacy
```

### 11.6 Интеграция (после слияния)

- Живой прогон владельца: включить расписание на 6 ч; через 2 дня — «Since yesterday» на живых данных, A8 для Fluid/Maple/Morpho не «—», разложение ΔV сходится с итогом до $0.01.
- `/replay/<id>` на настоящем наборе; `pnpm replay:check` в CI.
- Все команды §11.3–11.5 на объединённой ветке.

---

## 12. Риски и открытые вопросы

| Риск | Что делаем |
|---|---|
| Morpho GraphQL удаляется 2027-01-31 | Живой сбор его не использует. Для A9 записи GraphQL делаются **до 2027-01-31** и коммитятся; после этой даты пересобрать набор из GraphQL нельзя, только из архивного RPC |
| Бесплатный архивный RPC недоступен (publicnode требует токен) | A8 работает без архива (история и Morpho REST); архив — опция с явным текстом в UI; A9 — записанный набор, проверка без сети |
| Масштаб `monthlyApy` Maple выведен, а не задокументирован; интроспекция закрыта | Диапазонная проверка и сверка с DefiLlama в тесте; при выходе за диапазон — `decode`, а не число |
| Ошибочный `llamaPoolId` в реестре | Сверка TVL ±25% → `estimate` + сигнал; каждый id в PR с ссылкой на страницу пула |
| Будущий граф прочтут как прогноз | Только «can become up to» для роста капа; блок «Can be revoked» и «allocator can move money» всегда виден |
| Break-even прочтут как вероятность | Явная строка «This is not a probability» под числами; тема help; формулировка «less often than once every T years» |
| Подгонка повтора | Правила в коммите этапа 0; `replay:check` проверяет предка; «What it would have missed» обязателен и не сворачивается |
| Утечка адреса при расписании | Расписание выключено по умолчанию; переключатель рядом с текстом о том, кто видит адрес; публичный хост из env помечается честно |
| Объём | Потоки независимы; A9 можно выпустить на запасном инциденте, если основной не собирается (§6.7) |

Открытые вопросы владельцу: (1) какой архивный RPC он готов использовать для записи A9 (нужен один раз); (2) `APY_ref` по умолчанию — Aave v3 USDC, или своя ставка; (3) показывать ли Replay в nav живого режима.

### 12.1 Решения владельца (этап 0, 2026-12-12)

1. **Архивный RPC для записи A9** — бесплатные `eth.drpc.org` или `rpc.mevblocker.io` (Ethereum) и `arbitrum.drpc.org` (Arbitrum), только через переменные окружения `LOOKTHROUGH_ARCHIVE_RPC_<chainId>` (`LOOKTHROUGH_ARCHIVE_RPC_1`, `LOOKTHROUGH_ARCHIVE_RPC_42161`); URL не пишется ни в файлы, ни в логи.
2. **`APY_ref` по умолчанию** — Aave v3 USDC supply APY сети позиции; пользователь может переопределить (`config.apyRef`, факт `assumption`).
3. **Replay в навигации** — пункт Replay виден в nav и в демо, и в живом режиме (§9.1 обновлён).

### 12.2 Итоги этапа 0

- C-27…C-37 приняты в `docs/contract-changes.md` с перечнем отступлений (форма `PendingEffect`, id будущего снимка `{baseId}~future-{until без двоеточий}-{variant}`, `ReplayResult.frames[].vault`, `firstFlag`, `LiveChainId` для живого сбора).
- Правила повтора зафиксированы коммитом `43607a0` (§6.4).
- **Расхождение эталонов — решено (поток engine, 2026-12-13):** реализованная доходность имеет приоритет над заявленной, как в формулах §3.1. Эталон §3.3 и e2e (3) §10.2 обновлены под результат ядра: 46.8 месяца (до 67.6), раз в ≈10.6 года (15.4), порог N = 12 — 30.5% (8.51% в худшем случае, `0.0851`). Фикстуры перегенерированы `fixtures-check --write`.
