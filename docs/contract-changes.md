# Contract changes

Решения, принятые при заморозке контракта (этап 0, 2026-12-10). PRD §9 не меняется; здесь записано, как закрыты пробелы и одно противоречие. Где PRD молчит, источником истины служат `fixtures/demo/*.json`: ядро обязано воспроизвести их по правилам ниже. Каждое решение принято в пользу формул §7.

## C-01. Сумма на узле (A1): объединение, без двойного счёта

PRD задаёт поток по рёбрам, но не говорит, как узел складывает входящие рёбра. Сумма по путям считала бы один доллар дважды: доллар Hightide зависит от USDC и как номинал vault, и через обеспечение `yUSD → rUSD → USDC`.

Правило:

1. Дерево аллокаций — рёбра `holds`, `deposits_into`, `allocates_to`. Для его узлов `usd = Σ usd входящих рёбер`, `usd(ребра) = usd(from) × share`.
2. Атом — остаток узла дерева: `usd(узла) − Σ исходящих аллокаций` (позиция без площадки, idle площадки, рынок), если он больше нуля.
3. Для атома берутся все пути зависимостей, которые начинаются в любом узле цепочки `wallet → … → атом`. Рёбра зависимостей дают множитель 1, `backed_by` дают множитель `share`; рёбра с `backEdge: true` не обходятся; `backed_by` раскрывается на глубину не больше 4. Охват `reach(атом, N) = min(1, Σ по путям в N)`.
4. Для остальных узлов `usd(N) = Σ_атомов usd(атома) × reach(атом, N)`.
5. `usd` ребра зависимости равен `usd(from)`, ребра `backed_by` равен `usd(from) × share`, включая обратные рёбра (для рисования дуги).

## C-02. Какие рёбра строятся

- `denominated_in`, `runs_on`, `lives_on` идут только от площадки. У позиции без площадки (ERC-20) эти же три ребра идут от узла позиции: концы рёбер шире, чем в §6.2. Узел `protocol:erc20` («Direct holdings (ERC-20)») держит прямые остатки.
- От рынка идут только `collateralized_by` (атрибут `lltv`) и `priced_by`. Номинал рынка совпадает с номиналом площадки и отдельным ребром не дублируется.
- `issued_by` идёт от каждого актива с записью в реестре.
- Idle в `composition` виден как строка с `marketId: null`. Ребро на него есть с P-W1 (ниже): `allocates_to` от площадки к активу номинала с `attrs.role: "idle"`.
- Пул Aave моделируется псевдорынками по залогам: `market:{chainId}:aave-v3-{reserve}-{collateral}` (например, `market:1:aave-v3-usdc-wsteth`). Доли — оценка pro-rata. Флаг `pooled-estimate` стоит на площадке и псевдорынках, а у всех производных фактов, куда входят их доллары, `confidence` равен `estimate`. Хвост `NodeId` рынка поэтому бывает slug-ом, а не только id или адресом.
- Площадка Aave — адрес aToken резерва.

## C-03. Оси экспозиции

- Строка оси считается тем же объединением, что и в C-01, но учитываются только пути, последнее ребро которых — ребро оси: `protocol` → `runs_on`, `denomination` → `denominated_in`, `chain` → `lives_on`, `collateral` → `collateralized_by`, `issuer` → `issued_by`, `oracle` → `priced_by`, `curator` → `curated_by`. Поэтому на оси `collateral` у wstETH стоит $33,250 (только залог), хотя узел wstETH несёт $40,250.
- Строки оси `venue` — площадки позиций, а для позиций без площадки сам узел позиции.
- Пути в `paths` — путь по дереву от `wallet` до узла дерева `T`, затем путь зависимостей до строки; `usd = usd(T) × Π share backed_by`. Порядок: `usd` по убыванию, затем более короткий путь, затем лексикографически по `nodeIds.join("|")`. Берутся первые три.
- Строки идут по убыванию `usd`, при равенстве — по `nodeId`. `top1Share` — доля первой строки, `nEff = 1 / Σ share²` только для разбивающих осей.

## C-04. `depth`

`wallet` 0, `position` 1, `venue` 2, `market` 3. Актив, который служит номиналом или залогом, получает 4, иначе 4 плюс уровень обеспечения (берётся минимум). `opaque` получает уровень обеспечения. У `issuer`, `oracle`, `curator`, `protocol`, `chain` стоит `depth: -1`: это не колонки sankey (схема допускает `-1`).

## C-05. Обратные рёбра

DFS по `backed_by` идёт от активов-корней (номиналов и залогов) в порядке `NodeId`, дети — тоже в порядке `NodeId`. Ребро в узел, который ещё на стеке, получает `backEdge: true`, а оба его конца — флаг `loop`. В демо обратное ребро `rUSD-demo → yUSD-demo`, как и требует §10.

## C-06. Противоречие: перенос шока по обратным рёбрам

§7 A2 говорит, что по обратным рёбрам шок не переносится. Эталон `yusd-collapse` (§10) переносит падение yUSD на rUSD (`0.5 × 0.8 = 0.4`) как раз по обратному ребру `rUSD → yUSD`. Решено в пользу эталона: перенос идёт по любому ребру `backed_by` (от обеспечения A к активу B: `drop(B) = s × drop(A)`), но каждый актив получает шок не больше одного раза за шок (множество посещённых, исходный актив входит в него), глубина не больше 4. Петля поэтому завершается, а повторного шока исходного актива нет.

## C-07. Верхняя граница при неподвижном оракуле

`high = S` (рынок теряет всё предложение) применяется, только если `1 − x < LLTV`, то есть если занять остаток ликвидности под завышенный залог выгодно. Иначе `high` считается по профилю `at-lltv` без ликвидаций. Для yUSD (`0.2 < 0.915`) это даёт эталонные $8,000. При малом сносе (yUSD −2% в `usdc-depeg-10`) верхняя граница перестаёт абсурдно равняться всему рынку.

## C-08. Правила стресса, которых нет в PRD

- Диапазон рынка: `v` считается по профилю из `assumptions` (`market-average`, если есть `collateralUsd`, иначе `at-lltv`), с `η`; `low` — `market-average` при `η = 1`; `high` — `at-lltv` с `η` для живого оракула, для неподвижного — C-07. Затем `low = min(low, v)`, `high = max(high, v)`.
- Номинал: актив с ненулевым падением `d`, в котором номинирована площадка, даёт шаг `direct_revaluation` на площадке (доля `d`) и затем `position_loss`. Если в активе номинирована ERC-20-позиция, `direct_revaluation` стоит на самой позиции.
- Доли убытка площадки из разных источников складываются, сверху ограничены 1. Убыток позиции не больше её `valueUsd`.
- Шаги рынка, площадки и позиции не пишутся, если `high = 0`. `shock_origin` и `backing_passthrough` пишутся всегда (эталон содержит rUSD с нулевым убытком).
- `step` — число переходов от узла шока. `trace` отсортирован по `(step, nodeId, rule)`. У активов `lossShare` равен падению, а `lossUsd` — сумме `v`-убытков позиций, дошедших через актив. У рынка `lossUsd = usd(рынка) × lossShare`, у площадки — `usd(площадки) × lossShare`.
- `venue_failure`: шаг 0 с правилом `venue_failure` на узле, далее `position_loss`.
- `asset_default`: `oracleFollows` берётся из типа оракула, как при `"auto"`.
- `positions[].rules` — правила на путях к позиции в порядке `shock_origin, venue_failure, backing_passthrough, market_bad_debt, market_drain_bound, direct_revaluation, vault_socialization, position_loss`. У позиций, которых волна не достигла, список пуст.
- `notModelled` всегда содержит `wallet:demo` (порядок выхода, фаза 2). К нему добавляются псевдорынки Aave с шокнутым залогом (пул общий) и рынки с живым оракулом и `high > 0` (глубина DEX, каскады). Список отсортирован по `nodeId`, затем по `reason`.
- `formula` и `inputs` — пояснение для UI. `fixtures:check` должен сравнивать числа, структуру трассы и правила, но не текст формулы.

## C-09. `usdc-depeg-10` — два шока

USDC в Ethereum и USDC в Base — разные узлы. Чтобы пресет «переоценивал весь портфель», в нём два шока `asset_default` (`recovery 0.9` на оба).

## C-10. Факты синтетического снимка

§10 требует `kind: "fixture"` у всех фактов. Поэтому при `inputs.synthetic = true` производные числа тоже получают `{ kind: "fixture", note: "derived: <формула>" }`, а не `kind: "derived"`. Соглашения о `FactId`: `pos:{id}.{field}`, `{nodeId}.{field}` (входы площадок и рынков, `{venueId}.alloc.{marketKey|idle}.usd|share`, `{venueId}.pending.{i}`), `{nodeId}.usd`, `{edgeId}.usd`, `{edgeId}.share`, `exposure.{axis}.{nodeId}.usd|share`, `exposure.{axis}.nEff|top1Share`, `totals.*`. `usd` узла wallet ссылается на `totals.valueUsd`. Ещё одна проверка сверх инвариантов 1–7: `Num.v` совпадает с `facts[f].value` (`checkSnapshotConsistency`).

## C-11. `CollectInputs` и реестр

- Форма зафиксирована в `packages/schema/src/inputs.ts`: позиции, площадки (с аллокациями, pending, `protocolSlug` для `runs_on`, `pooled`), рынки (по `key`), факты, состояние источников.
- В демо реестр вложен в `inputs.registry`. Так снимок воспроизводится без вымышленных активов в `registry/*.yaml`. Если `inputs.registry` задан, ядро использует его вместо реестра репозитория.
- Схема реестра (`RegistrySchema`) лежит в `packages/schema/src/registry.ts`. Источник записи — https-URL или `synthetic:<пояснение>`. `backing: []` — терминальный актив (fiat-stable, LST, wrapped): рёбер `backed_by` нет, флага `unknown-backing` нет. Этот флаг ставится только при отсутствии записи.
- `stale-registry` считается относительно `asOf` снимка (больше 90 дней).

## C-12. Сигналы фазы 1

Пороги — фаза 2, но снимок обязан иметь `status`. Детерминированные правила, по порядку: `unknown-backing` (alarm, по активу), `fixed-oracle-market` (attention, по рынку с ненулевым `usd`), `backing-loop` (attention, по активу с `loop`), `stale-registry` (attention, по активу), `pending-change` (attention, по pending-элементу площадки), `source-error` (alarm, по источнику). Внутри правила сигналы идут по `nodeId`. `level` — худший из сигналов или `ok`. Тексты — в `snapshot.json`.

## C-13. Итоги и лестница выхода

- `totals.statedApy = Σ valueUsd × apy.stated / totals.valueUsd`, где `null` считается нулём.
- `totals.withdrawableNowUsd = Σ exit.now.usd`.
- В фазе 1 все горизонты получают `min(valueUsd, poolFreeUsd)` с механизмом `instant`. У ERC-20 это `valueUsd` и `poolFreeUsd: null`. Тексты `note` — в фикстуре.

## C-14. Состав демо, которого нет в §10

- Steakhouse: TVL $400M, рынки wstETH/USDC (S 400, B 300, V 600, LLTV 0.86) и cbBTC/USDC (S 500, B 400, V 900, LLTV 0.86), суммы в $M. Пул Aave USDC: $3B, utilization 0.78, залоговая база 60% wstETH и 40% cbBTC (оценка).
- USDS обеспечен на 100% `opaque:sky-reserves-demo`; sUSDS — на 100% USDS. Обеспечение выбрано так, чтобы пресеты не цепляли друг друга через sUSDS-рынок с LLTV 0.965.
- id рынков Morpho — синтетические (`0xa1…a1`, `0xb1…b1` и т.д., 64 hex).
- cbBTC не удалось подтвердить по официальной документации Coinbase, поэтому у него заглушка `0x5555…5555` с пометкой «(demo address)». Оракулы и кураторы тоже получили заглушки. Подтверждённые адреса с источниками перечислены в `fixtures/allowlist-addresses.txt`.

## C-15. Пакет схемы и инструменты

- Кроме файлов из §9.1, в `packages/schema/src` добавлены `inputs.ts`, `registry.ts`, `invariants.ts` (`checkSnapshotInvariants`, `checkSnapshotConsistency`, `checkStressResult`) и `json-schema.ts` (`toJsonSchemas`; CLI: `pnpm --filter @lookthrough/schema json-schema`).
- Пакеты публикуют TS-исходники (`exports: ./src/index.ts`), относительные импорты пишутся с расширением `.ts` (`allowImportingTsExtensions`). Так Node 22 исполняет их без сборки.
- Версии выбрал резолвер под cooldown: TypeScript 7.0.2, zod 4.6.7, vitest 5.1.2, vite 8.4.1, React 19.3.1, react-router 8.5.3, hono 4.13.23, viem 2.58.10. Скрипт сборки esbuild запрещён (`allowBuilds: esbuild: false`): установочных скриптов нет.

## C-16. ACCEPTED: соглашения движка и адаптеров (этап E)

Статус: ACCEPTED (оркестратор, интеграция 2026-12-10) как написано, включая закрытие пробела контракта (ниже). Ниже — решения, которые движок принял там, где контракт молчал.

**Ядро**

- `SourceHealth.id` имеет вид `{kind}:{chainId}:{address}`. Упавший источник ставит флаг `source-error` на площадку `venue:{chainId}:{address}` или позицию с этим `tokenAddress`. Сигнал: «{label} failed: {error}.», `nodeId` — найденный узел или `null`.
- Позиция с упавшим источником не пропадает: адаптерный слой отдаёт её с `valueUsd.v = null`, `venueAddress: null`, `denomAssetAddress` = адрес токена из конфига. Лестница выхода такой позиции — `unknown`.
- Актив без записи в реестре получает ребро `backed_by` на `opaque:unknown-{chainId}-{address}` («Unknown backing of 0x1234…abcd»), доля — факт с `confidence: unknown`, флаг `unknown-backing`. Неизвестный куратор — узел `curator:{address}`. Оракул без записи — `oracleKind: unknown`.
- Площадка на паузе: все горизонты лестницы — 0 USD с механизмом `unknown`.
- Несколько шоков одного актива складываются как `drop = 1 − Π(1 − dᵢ)`.
- `venue_failure` допустим для venue, market, protocol, curator и position. `oracle_failure` — `shock_origin` на оракуле и `market_drain_bound` с треугольником 1 на его рынках. Pooled-рынки уходят в `notModelled`. Узлы `opaque:*` можно шоковать.
- Неверный запрос стресса (`StressInputError`: неизвестный узел, узел не того типа) — HTTP 400 `invalid_request`.

**Адаптеры**

- Все RPC-чтения снимка идут через Multicall3 на одном блоке на сеть (`blocks` в `CollectInputs`). REST Morpho отвечает на своём `last_indexed_block`; эти факты имеют `source.kind: http` с `fetchedAt` и `jsonPath`.
- Цены — AaveOracle сети (Chainlink, 8 знаков) на блоке снимка. Для стейблкоина из реестра, которого нет в оракуле, — `assumption` `stablecoin-par` = $1. Иначе — `null` с `unknown`.
- Aave v3: `tvlUsd = totalAToken × price`, `freeUsd = balanceOf(underlying, aToken) × price`, `frozen` = frozen или не active. Псевдо-рынки: залоговые резервы пула (collateral enabled, LT > 0, active), если их доля в долларах предложения ≥ 1% базы. Аллокация = `tvlUsd × доля` после перенормировки на оставшиеся, `confidence: estimate`. Оракул псевдо-рынка — AaveOracle. Ключ — `aave-v3-{loan}-{collateral}`.
- Morpho V1: аллокации из `/vaults-v1/{chain}:{addr}/allocations`. Idle-рынок (нулевой залог) идёт как `role: idle`. `freeUsd = idle + Σ min(аллокация, ликвидность рынка)` по очереди вывода. `pending.supply_cap` даёт `cap-change`, `pending.removal` — `other`.
- Morpho V2: аллокации — капы `market_v1` (`allocated_assets`), `freeUsd = idle_assets + liquidity_adapter_available_assets`. Pending абсолютного и относительного капа — `cap-change`, удаление адаптера — `adapter-removal`. Адаптеры других видов не моделируются: источник `morpho-v2-adapters:{chain}:{vault}` с `ok: false`, площадка получает `source-error`.
- Рынки с аллокацией меньше $1 опускаются, если у них нет pending.
- `collateralUsd` рынка Morpho = последняя дневная точка `/state/history` × `price()` оракула рынка на блоке снимка × цена займа, `confidence: estimate`.
- APY для Morpho и ERC-4626 в фазе 1 — `null`: в REST v0 нет поля, а считать по истории цены доли — фаза 2. У Aave APY считается из `liquidityRate` (`stated = base`).

**Сервер**

- Защита локального API от DNS rebinding и CSRF: запрос с `Host` не из `127.0.0.1:<port>`, `localhost:<port>`, `[::1]:<port>` получает 421 `forbidden_host`. Не-GET с чужим `Origin` или `Sec-Fetch-Site: cross-site` (кроме разрешённых origin) — 403 `forbidden_origin`. POST без `Content-Type: application/json` — 415 `unsupported_media_type`. Это коды и статусы сверх §9.5 (там 400/404/500). CORS выставляется только для origin из `--allow-origin` / `LOOKTHROUGH_ALLOWED_ORIGINS`; `dev`-скрипт сервера разрешает `http://localhost:5173` и `http://127.0.0.1:5173`. `HttpClient` веба должен слать POST с `Content-Type: application/json`.

**Пробел контракта (принято)**

`CollectInputs` не нёс символов токенов, поэтому актив без записи в реестре был подписан адресом («Unknown asset 0x4c9e…68b3»), хотя адаптер знает его `symbol()`. Решение: необязательное поле `tokens: Record<"{chainId}:{address}", { symbol: string; decimals: number }>` в `CollectInputs` (`TokenMetaInputSchema`, символ 1–64 знака, `decimals` 0–255).

- Адаптеры кладут туда то, что вернули `symbol()` и `decimals()` на блоке снимка (`tokenMeta`), только при успешном чтении обоих; символ из реестра туда не пишется.
- Ядро берёт символ только для подписи актива без записи в реестре. Символ задаёт контракт токена (атакующий может назвать токен «USDC» или «USDС» с кириллической С), поэтому правило безопасности:
  - символ принимается, только если весь состоит из печатного ASCII (`0x20–0x7e`); любой другой знак (омоглиф, управляющий символ) отбрасывает символ целиком; длина обрезается до 16 знаков;
  - символ, совпадающий с любым символом реестра без учёта регистра, отбрасывается;
  - подпись всегда несёт явную пометку и маскированный адрес: `label = "{symbol}? (unregistered 0x1234…abcd)"`, opaque — «Unknown backing of {symbol}? (unregistered 0x1234…abcd)». Без принятого символа — прежние «Unknown asset 0x1234…abcd» и «Unknown backing of 0x1234…abcd»;
  - on-chain символ никогда не попадает в `GraphNode.symbol`: это поле задаёт только реестр. Web берёт фирменные иконки только по `symbol` из реестра, а актив с флагом `unknown-backing` всегда рисует нейтральной иконкой «?».
- Числа из `tokens` не берутся. Без поля подпись прежняя («Unknown asset 0x…»). Демо поля не несёт, `snapshot.json` от него не меняется.

**Адреса**

В `fixtures/allowlist-addresses.txt` добавлены настоящие контракты с источниками: Multicall3, PoolAddressesProvider и AaveOracle Aave v3 (Ethereum, Base), USDT, DAI, stETH, WETH (Ethereum, Base), cbBTC, WBTC, кураторы Steakhouse и Hyperithm, а также публичные адреса рынков из `fixtures/recorded` (залоги, оракулы, адаптер). Адресов пользователей там нет: кошелёк записей — заглушка `0x1111…1111`.

## C-17. ACCEPTED: `snapshotId: "latest"` на сервере и пресеты живого режима

Статус: ACCEPTED (решение оркестратора, волна исправлений 2026-12-10).

- `POST /api/stress` принимает `snapshotId: "latest"` (PRD §9.4) и считает стресс по последнему сохранённому снимку. `StressResult.snapshotId` — настоящий id этого снимка. Без снимков — 404 `no_snapshot`.
- `GET /api/presets` в режиме `demo` отдаёт `fixtures/demo/presets.json`, как раньше. В режиме `live` пресеты строит чистая функция ядра `suggestPresets(snapshot)` из последнего снимка, а без снимка ответ `{ items: [] }`. Каждый запрос несёт настоящий `snapshot.id` и только id узлов этого снимка:
  - `collateral-drop` — залоговый актив (цель `collateralized_by`) с наибольшим `usd` падает на 30%, `oracleFollows: "auto"`;
  - `base-depeg` — актив номинала (цель `denominated_in`) с наибольшим `usd` и все активы номинала с тем же символом реестра в других сетях, `asset_default` с `recovery 0.9`;
  - `venue-failure` — площадка с наибольшим `usd`, `lossPct 1`;
  - `oracle-failure` — оракул `fixed` или `nav` с наибольшим `usd`, который оценивает хотя бы один не-pooled рынок; пресета нет, если такого оракула нет.
- Ничья по `usd` решается порядком `NodeId`; узлы с `usd ≤ 0` не выбираются. Форма ответа (`PresetsResponse`) не меняется, web не переписывает `snapshotId`.

## C-18. ACCEPTED: единое правило композиции стресса (волна исправлений, 2026-12-10)

Статус: ACCEPTED (оркестратор, бриф волны исправлений по итогам ревью). Уточняет C-06, C-08 и C-16. Четыре демо-пресета побайтно не изменились; `yusd-collapse` — 5536.00 / 8000.00.

- Независимые убытки одного узла складываются как `1 − Π(1 − dᵢ)` для всех видов шоков: несколько шоков одного актива, убытки рынка из разных источников (`market_bad_debt`, `market_drain_bound`, `venue_failure` на рынке), убытки площадки (социализация, `direct_revaluation`, `venue_failure` на площадке, протоколе или кураторе) и позиции. Прежнее «складываются, сверху ограничены 1» из C-08 отменено.
- Социализация остаётся суммой `Σ allocation_m × lossShare_m / TVL` по рынкам vault: это разбиение долларов, а не композиция шоков.
- Доля убытка рынка ограничена 1 до умножения на долю аллокации, поэтому позиция никогда не теряет больше `valueUsd` при любом наборе шоков.
- Перенос по `backed_by` внутри одного шока: актив получает `min(1, Σ по простым путям Π s × x)`, как охват в C-01 (путь не посещает узел дважды, глубина не больше 4, обратные рёбра проходятся по C-06). Порядок рёбер на результат не влияет. Между шоками — правило композиции выше.
- `oracle_failure`: `v = low = (S − B) / S` (свободную ликвидность занимают под неверно оценённый залог), `high = 1` (всё предложение). Без `S` или `B` — точка 1, как раньше.
- `trace[].lossShare` показывает применённое (композированное) значение. Шаг `backing_passthrough` с несколькими путями несёт `inputs: { paths, dropA }`.

## C-19. ACCEPTED: один санитайзер для всех недоверенных подписей (M-1, волна исправлений)

Статус: ACCEPTED (бриф волны исправлений). Расширяет правило C-16 с символов в `tokens` на все подписи из недоверенных источников.

- Одна функция `sanitizeLabel(raw, max)` в `@lookthrough/core` (`labels.ts`): переводы строк — в пробел; управляющие, bidi и прочие format-символы (`\p{Cc}`, `\p{Cf}`) вырезаются; любой другой символ вне печатного ASCII (омоглиф) отбрасывает подпись целиком; пробелы схлопываются; длина обрезается. Отличие от C-16: управляющий символ теперь вырезается, а не отбрасывает символ (`"yUSD\0"` → `yUSD?`), пометка `unregistered` и маскированный адрес остаются.
- Символы: `untrustedSymbol` (16 знаков, без совпадения с символом реестра без учёта регистра). Подпись токена без записи в реестре — `SYM? (unregistered 0x1234…abcd)`, а при отказе или коллизии — `unregistered 0x1234…abcd`. В `CollectInputs.tokens` пишется только чистый символ без коллизии.
- Применяется на границе адаптеров: `symbol()` в `tokenMeta`, `name()` ERC-4626 (64 знака, иначе `ERC-4626 vault 0x1234…abcd`), `name` vault из REST Morpho (64 знака, иначе `Morpho vault 0x1234…abcd`). Подписи рынков Morpho и псевдорынков Aave собираются только из очищенных частей, поэтому `USDC / USDC (91.5%)` с поддельным залогом становится `unregistered 0x1234…abcd / USDC (91.5%)`.

## C-20. ACCEPTED: проверка снимков, https-only URL, лимиты API, структурные ошибки RPC (волна исправлений)

Статус: ACCEPTED (бриф волны исправлений, пункты M-2 и L-1…L-5).

- `validateSnapshot(raw)` в `@lookthrough/schema`: zod-схема, инварианты 1–7 и проверки согласованности. Сервер вызывает её перед записью (невалидный снимок не сохраняется, `POST /api/collect` отвечает 500 `invalid_snapshot`) и при чтении (битая строка пропускается, отдаётся предыдущий хороший снимок). Инвариант 5 не проверяется у пустого портфеля (итог 0).
- Все URL в схеме (`attrs.url`, `llamaRiskUrl`, `url` площадки и рынка во входах, `url` http-источника, `source` реестра, `url` в конфиге erc4626) принимают только `https://` с хостом. `javascript:`, `data:`, `http:` и прочее отклоняются.
- `StressRequest.snapshotId`: не длиннее 64 знаков. Тело запроса к `/api/*` больше 64 КБ — 413 `payload_too_large`. Новые коды ошибок сервера: `payload_too_large`, `invalid_snapshot`.
- Ошибка RPC хранится структурно: `{ kind: http | jsonrpc | network | timeout | decode, status?, rpcCode?, message }`, текст из фиксированной таблицы. Свободный текст провайдера не попадает ни в факты, ни в `SourceHealth`, ни в SQLite, ни в API, ни в логи.

## P-W1 (ACCEPTED, web-агент). Явные idle-рёбра для карты

Статус: ACCEPTED (оркестратор, интеграция 2026-12-10). Реализация:

- Для каждой площадки ядро строит ребро `allocates_to:{venueId}>{denomAssetId}` с `attrs.role: "idle"`, если `1 − Σ share` её рёбер `allocates_to` в рынки больше 1e-9. Это явный idle (`market: null`) и любая нераспределённая часть: у ERC-4626 без разбивки по рынкам (sUSDS) это весь TVL, `share = 1`. У пула Aave псевдорынки покрывают 100%, ребра нет.
- Факты по C-10: `{edgeId}.share` (`derived: 1 − Σ allocates_to market shares`, входы — доли рынков; у pooled-площадки `estimate`) и `{edgeId}.usd` (`usd(from) × share`). Инвариант 3 выполняется: доли рынков и idle в сумме 1.
- В обходе A1 (`lookThrough`) рёбра дерева, ведущие не в узел дерева (wallet, position, venue, market), не участвуют: idle остаётся остатком-атомом площадки, как в C-01. Поэтому `usd` узлов, экспозиция и все стресс-результаты не меняются.
- Позиции без площадки (ERC-20) уже имеют явное ребро `denominated_in` с полным `usd`; карта рисует ленту по нему.
- Демо пересобрано движком (`node scripts/fixtures-check.mjs --write`): в `snapshot.json` добавлены 3 ребра (Steakhouse → USDC $5,000, Hightide → USDC $2,000, sUSDS → USDS $15,000) и 6 фактов, больше ничего. Файлы `stress/*.json` побайтно не изменились; `yusd-collapse` — 5536.00 / 8000.00.
- Web больше не вычитает: лента «площадка → номинал» берётся из ребра с `role: "idle"`, лента позиции без площадки — из её `denominated_in`.

Исходное предложение:

C-02 делает idle неявным остатком. Карте экспозиции нужна лента «площадка → номинал» для нераспределённой части и для позиций без площадки, иначе ширина ленты USDC выводится в web вычитанием `usd(площадки) − Σ allocates_to`. Сейчас web так и делает, но только для геометрии лент; число на экран не выводится. Предложение: движок строит ребро `allocates_to` (или `denominated_in` с `attrs.role: "idle"`, поле уже есть в схеме) от площадки к активу номинала с `usd` и `share` остатка и фактами `{venueId}.alloc.idle.*`. Обходной путь в web не мешает: если рёбра появятся, он их просто использует.

## P-W2 (DEFERRED → фаза 2, web-агент). Факты для чисел стресса

Статус: DEFERRED (оркестратор, интеграция 2026-12-10). В фазе 1 popover убытков остаётся формулой трассы (inline-провенанс `kind: "stress"`); схема `StressResult` не меняется.

`StressResult` не ссылается на `FactId`, поэтому provenance popover для убытков показывает формулу, входы и допущения из `TraceStep`, а не `Fact`. Предложение на фазу 2: `StressResult.facts: Record<FactId, Fact>` с `source.kind: "derived"` и ссылками `f` у `totalLossUsd` и `positions[].lossUsd`. Пока web строит inline-провенанс с `kind: "stress"`.

## C-21. ACCEPTED (оркестратор): управление кошельками из UI

Владелец хотел задать кошелёк в интерфейсе, а не в конфиге. В фазе 1 это было невозможно: адаптеры читают только явно перечисленные позиции, а API — только на чтение.

- Схема: `GET /api/wallets` → `WalletsResponse` (кошельки + источник RPC по сетям: `env` или `public`, только хост); `POST /api/wallets` с `AddWalletRequest` → сервер находит позиции адреса (discovery), сохраняет конфиг (0600) и собирает снимок → `AddWalletResponse`; `DELETE /api/wallets/:id` → `RemoveWalletResponse`. Новые коды ошибок: `duplicate_wallet`, `discovery_failed`. В demo-режиме все три отвечают 400 `demo_mode`.
- Discovery (адаптеры, чистая функция поверх RPC/HTTP): Aave v3 — все резервы пула на обеих сетях (ненулевой aToken); Morpho — позиции пользователя в vault V1/V2 через REST; ERC-4626 и ERC-20 — балансы по списку из реестра и известных vault. Пыль < $1 отбрасывается.
- RPC: если переменная окружения сети не задана, сервер использует публичный RPC (`ethereum-rpc.publicnode.com`, `base-rpc.publicnode.com`) и сообщает об этом в `rpc[]`; UI обязан явно показывать, что адрес виден публичному провайдеру.
- Защита: записывающие маршруты под тем же guard (Host, Origin/Sec-Fetch-Site, JSON), лимит тела, адрес валидируется схемой; конфиг пишется атомарно.

## C-22. ACCEPTED (движок, redesign R-2): сигналы — категория, тяжесть, доллары; статус только от риска

На живом кошельке статус «alarm» поднимали пробелы реестра у залогов общего пула Aave (USDe, sUSDe, rsETH, weETH, osETH): пробел в данных, а не опасность для денег. Сигнал теперь говорит, к чему он относится и насколько он важен в долларах.

- Схема (аддитивно, поля опциональны для старых снимков; движок пишет их всегда): `Signal.category: "risk" | "coverage" | "data"`, `severity: 0..4` (info, note, watch, high, critical), `title` (≤ 60 символов, без адресов), `positionIds`, `usd`, `share` (= usd / totals.valueUsd), `helpId` (тема справки из docs/redesign.md §4). `level` остаётся (`attention | alarm`), выводится из тяжести: `severity ≥ 3 → alarm`.
- `status.level` считается только по `risk`: `alarm`, если есть тяжесть 4; `attention`, если есть ≥ 2; иначе `ok`. Новое `status.counts: { risk, coverage, data }`.
- Порядок: категория (risk, data, coverage), тяжесть по убыванию, `usd` по убыванию, `code`, `nodeId`.
- Правила (`buildSignals`, `core/graph.ts`; `share` — доля портфеля, `pooledOnly` — до актива доходят только через залог общего пула):

| code | category | severity |
|---|---|---|
| `unknown-backing` | coverage | pooledOnly: 0 при < 1%, иначе 1. Иначе: 1 (< 1%), 2 (1–5%), 3 (5–20%), 4 (> 20%) |
| `unmapped-venue` (C-23) | coverage | 1 (< 10%), 2 (10–30%), 3 (> 30%) |
| `stale-registry` | coverage | 1 |
| `unpriced-position` | data | 2 |
| `source-error` | data | 2; 3, если позиции источника > 20% последнего известного значения (по предыдущему снимку) |
| `fixed-oracle-market`, `nav-oracle-market` | risk | 1 (< 1%), 2 (1–10%), 3 (> 10%) |
| `loop-fixed-oracle` | risk | 3; 4 при > 20% — фиксированный оракул на залоге из петли обеспечения |
| `backing-loop` | risk | 2 (< 5%), 3 |
| `pending-change` | risk | 2; 3, если исполнима в ближайшие 72 ч |
| `paused` | risk | 4 (было `venue-paused`) |
| `frozen` | risk | 2 (было `venue-frozen`) |
| `low-exit` | risk | доля «вывести сейчас» < 50%: 2; 3 при позиции > 10% портфеля и доле < 10% (заменяет `exit-constrained`) |
| `concentration` | risk | 2: строка оси collateral, issuer (кроме эмитента самого депозита), oracle или curator > 50% |
| `depeg` / `peg-deviation` | risk | 4 / 2: цена-факт стейблкоина реестра из оракула (не допущение par) отклонилась на ≥ 3% / ≥ 1% |
| `share-price-drop` | risk | 4 при падении > 0.1% к предыдущему снимку, иначе 2 |

- `buildSnapshot(inputs, registry, now, { previous })`: сервер передаёт последний сохранённый снимок (для `share-price-drop` и `source-error`). Функция по-прежнему чистая.
- Демо пересобрано движком: сигналы получили новые поля и новый порядок; добавлен `loop-fixed-oracle` (yUSD-demo / USDC, тяжесть 3); `status.level` остаётся `attention`. Стресс-фикстуры не изменились по числам; `yusd-collapse` — 5536.00 / 8000.00.

## C-23. ACCEPTED (движок, redesign R-3, R-4, R-5, R-9): покрытие, итоги, статус позиций, группы пулов

- **Unmapped (R-3).** `GraphNode.attrs.unmapped: true` на площадке, состав которой не читается: адаптер выставил `VenueInput.unmapped`, или это ERC-4626 без смоделированных рынков, чья доля не является записью реестра, обеспеченной on-chain активами на ≥ 99% (Fluid, Maple — unmapped; sUSDS — нет). Остаток такой площадки идёт ребром `allocates_to` с `attrs.role: "unmapped"` (новое значение), а не `idle`. Отклонение от R-3: новое значение `Flag` (`unmapped`) пока не добавлено — `apps/web` держит исчерпывающий `Record<Flag | "opaque", …>`; когда web его расширит, флаг добавляется одной строкой.
- **Итоги (R-4).** `totals.valueUsd` — сумма только оценённых позиций; позиция без цены или с упавшим источником исключается и считается, но не обнуляет итог и не делает его `unknown`. Новые опциональные поля: `withdrawableNowShare`, `apyCoverageShare`, `positionsActive | Empty | Unpriced | Failed`, `estimatedUsd`. **`statedApy` меняет смысл** (было: Σ value × apy / total, неизвестный APY = 0): теперь среднее только по позициям с известным APY, `apyCoverageShare` — какую долю стоимости оно покрывает.
- `snapshot.coverage: { mappedShare, unmappedShare, unknownBackingShare, estimatedShare }` (доли totals.valueUsd; unknownBacking — объединение долларов по правилу C-01). `ExposureAxis.coverageShare` — доля портфеля, зависящая хотя бы от одной строки оси (объединение).
- **Позиции (R-5, R-13).** `Position.status: "active" | "empty" | "unpriced" | "failed"` (`empty` — меньше `DUST_USD` = $1; `failed` — источник упал, `valueUsd.v = null`, ступени выхода `null`, никогда не 0). `Position.walletId`. `snapshot.positions` (и узлы-позиции графа) упорядочены: active по стоимости, затем unpriced, failed, empty; при равенстве — `id`.
- **Пулы (R-5).** Псевдорынки общего пула получают `attrs.poolId` (`"aave-v3:{chainId}"`), граф — `graph.groups: [{ id, kind: "pooled-collateral", label, memberNodeIds, venueIds, collateralUsd?, debtUsd?, liquidationThreshold? }]` (агрегаты пула — для оценки сверху в стрессе, C-25). `CompositionRow.yourUsd` у pooled-площадок = valueUsd × shareOfVenue. `attrs.minor: true` — узел дерева/актив меньше 1% портфеля (`MINOR_SHARE`), карта может свернуть его в «прочее». Математика экспозиции не меняется.
- **Выход (R-9, частично).** `Position.exit.flat: true`, когда все горизонты равны (поздние горизонты пока не моделируются).
- Демо пересобрано движком: новые поля, порядок позиций по стоимости, группа `aave-v3:1`.

## C-24. ACCEPTED (движок, redesign R-1, живой прогон): имена, реестр площадок, цены LST

- **Цены (пункт A, R-4).** PriceBook: AaveOracle → Chainlink token/USD → Chainlink token/ETH × ETH/USD (derived) → `convertToAssets` × цена базового актива для vault-share/LST с одним базовым активом (глубина рекурсии ≤ `MAX_RATE_DEPTH` = 4, циклы отсекаются) → допущение par для стейблкоинов. stETH на Ethereum получает цену (Chainlink STETH/USD).
- **Реестр.** Новые опциональные поля: `assets[].shortName` (≤ 12), `assets[].priceGroup` (`eth`, `btc`, `usd` или slug), `oracles[].shortLabel`, `curators[].shortName`. Новый файл `registry/venues.yaml` (`RegistryVenue`: chainId, address, name, shortName, protocolSlug, url?, llamaRiskUrl?, exit?, source, reviewedAt) — канонические имена ERC-4626 (Fluid, Maple, Sky, Ethena) и список, который сканирует обнаружение кошелька. `Registry.venues` опционально. Добавлены записи активов (USDe, sUSDe, eETH, weETH, rsETH, osETH, ezETH, rETH, cbETH, tBTC, LBTC, GHO, PYUSD, FDUSD, sDAI, stUSDS, syrup*), оракулов (Chainlink-фиды, оракулы Morpho-рынков Sky USDT) и кураторов (Sky Money, Hyperithm).
- **Кураторы.** `CollectInputs.curators` (опц.): имя и slug куратора из Morpho REST (`/v0/curators`, только verified), прошедшие санитайзер C-16; реестр имеет приоритет.
- **Одно правило имени (R-1.4).** `entityLabel` в core — для позиций и площадок всех адаптеров: символ реестра вместо имени токена («Fluid USDC», не «Fluid USD Coin»), имя куратора Morpho сохраняется, сеть указывается только вне Ethereum («Aave v3 USDC (Base)»). Узел площадки: имя из `venues.yaml`, иначе имя адаптера. Позиция показывает имя своей площадки; метка из конфига переименовывает только позицию.
- **`GraphNode.shortLabel`** (опц.): активы — `shortName`/символ; рынки — «{залог} / {заём}»; резервы Aave — «Aave v3 {SYM}»; площадки — `shortName`.
- **Неизвестные сущности (R-1.6, R-1.7).** Без записи в реестре: `label` — очищенный символ («weETH») или «Unknown token» / «Unknown curator» / «Unknown oracle», `attrs.unverified: true`, адрес остаётся в `address`. Форматы «SYM? (unregistered 0x…)», «Curator 0x…», «Oracle 0x…», «Unknown asset 0x…» удалены; суффикс сети в метках оракулов убран. Узел `opaque:unknown-…` остаётся (для целей стресса) с `attrs.synthetic: true`. Правила санитайзера C-16/C-19 не меняются.

## C-25. ACCEPTED (движок, redesign R-7, R-8): пресеты v2, вид результата стресса, оценка сверху для общего пула

- **Пресеты (R-7, §3.4.2).** `suggestPresets` возвращает не больше шести, в фиксированном порядке: `eth-collateral-drop`, `btc-collateral-drop` (все залоги ценовой группы из оси collateral падают на 40%, если на группу приходится ≥ 1% портфеля; только `wrapped`/`lst`/`other`), `weak-collateral-break` (крупнейший залог без записи в реестре, с fixed/NAV-оракулом, в петле или `synthetic`, ≥ 0.5%; залог вне общего пула предпочтительнее; −80%), `stable-depeg` и `stable-depeg-2` (семья номинала по символу на всех сетях, recovery 0.9; вторая — при ≥ 20%), `venue-failure` (крупнейшая площадка; протокол, если на нём ≥ 2 площадки и их сумма больше крупнейшей), `oracle-failure` (как раньше). **Исключение:** актив с символом номинала любой позиции никогда не цель падения залога. Каждый кандидат прогоняется через `runStress` и отбрасывается при `totalLossUsd.high = 0` и `notModelledUsd = 0`. Старые id `collateral-drop` и `base-depeg` больше не выдаются.
- `StressPreset` (опц.): `family` (`collateral-drop | collateral-break | stable-depeg | venue-failure | oracle-failure`), `rationale`, `targets: { nodeId, label }[]`. Демо-пресеты получили `family` и `rationale` вручную; запросы не менялись.
- Ценовые группы: `GraphNode.attrs.priceGroup` из реестра. Вместо отдельного шока `group_price` лимит шоков поднят с 8 до 24 (`MAX_SHOCKS`): группа раскрывается в шоки по активам, запрос остаётся обычным.
- **Результат (R-8)**, аддитивно: `resultKind` (`point` — low = v = high; `bound` — v = 0 < high; `not-modelled` — high = 0 при немоделируемой экспозиции; иначе `range`), `basis: { low, v, high }` (короткие фразы), `affectedUsd`, `unaffectedUsd`, `notModelledUsd` (объединение долларов позиций, проходящих через немоделируемые рынки). `notModelled[]` получили `code`, `usd` (доллары портфеля через узел; `null` у оговорок на весь портфель), `positionIds`; оговорки (`exit-order`, `dex-depth`, `pooled-borrowers`) уточняют посчитанное число и в `notModelledUsd` не входят. `positions[].exposedNotModelledUsd`, `positions[].path` (цепочка крупнейшего потока: шок → … → позиция). `TraceStep.lossUsdHigh` — верхняя граница рядом с центральным `lossUsd`.
- **Оценка сверху для общего пула (R-8).** Адаптер Aave пишет `VenueInput.pool { id, collateralUsd C, debtUsd D, liquidationThreshold LT }` (C — предложение залоговых резервов, D — долг резерва и залоговых резервов; долг незалоговых резервов не читается). Падение залога пула `d = Σ wᵢ·xᵢ` (wᵢ — доли псевдорынков резерва). Центр: `max(0, D − C·(1−d)·η) ÷ D`; верх: `max(0, 1 − (1−d)·η ÷ LT)` (все заёмщики на пороге); низ: центр при η = 1. Доля потерь резерва = это × utilisation резерва. Без агрегатов пула — по-прежнему `notModelled` (`pooled-collateral`), теперь с долларами.
- Отклонение от R-8: новый `TraceRule` `pooled_bound` не добавлен — `apps/web` держит исчерпывающий `Record<TraceRule, string>`. Шаг пула пишется на узел резерва с правилом `market_bad_debt`, формулой `pooled bound: …` и входами `{ C, D, LT, d, eta, u }`; переключение — одна строка, когда web добавит подпись.
- Демо пересобрано движком: в `inputs.json` резерв Aave получил синтетические агрегаты пула (C = $20B, D = $9B, LT = 0.80) и реестр демо — `priceGroup`. `eth-crash-40`: часть Aave перешла из `notModelled` в оценку сверху (центр $0, верх $3,393), итог $3,360 / $3,624 / $10,523. Остальные стресс-фикстуры изменились только добавленными полями; `yusd-collapse` — 5536.00 / 8000.00.

## C-26. ACCEPTED (движок, redesign R-11): маршруты кошельков и прогресс добавления

- Маршруты C-21 подключены в сервере: в live — `WalletManager` (apps/server/src/wallets.ts), в demo все четыре отвечают 400 `demo_mode`. Живой сервер стартует и без `lookthrough.config.json` (пустой конфиг; файл создаётся при первом добавлении); конфиг допускает ноль кошельков и позиций.
- `POST /api/wallets` → **202** `AddWalletAccepted { jobId }` сразу; ошибки до старта: 400 `invalid_request` (адрес, JSON), 409 `duplicate_wallet`. `GET /api/wallets/jobs/:jobId` → `WalletJob { status: running|done|failed, stages[{ id, label, status: waiting|running|done|failed, found, error }], discovered[], result: AddWalletResponse|null, error: { code, message }|null }`; 404 `not_found` для неизвестного или истёкшего (10 мин, в памяти). Стадии по порядку: `aave-v3:1`, `aave-v3:8453`, `morpho`, `erc4626`, `erc20`, `snapshot` (`WALLET_JOB_STAGES`). Упавшая стадия не валит поток и попадает в `result.failedStages`. Ничего не найдено → `failed` с `discovery_failed`, конфиг не трогается. Снимок не собрался → `failed` с `internal` (кошелёк уже сохранён).
- `AddWalletResponse` + `ignoredDust`, `failedStages`; `WalletSummary` + `valueUsd` (сумма известных значений позиций кошелька в последнем снимке, `null` без снимка); `RpcSource` + `envVar`; `HealthResponse` + `wallets` (0 в demo). Поля опциональны в схеме, сервер пишет их всегда.
- `DELETE /api/wallets/:id` → `{ snapshotId }`, `null` если кошельков не осталось; 404 `not_found`. `POST /api/collect` без позиций → 400 `invalid_request`. Добавление, удаление и сбор идут через одну очередь.
- RPC: без переменной сети сервер (и `collect`) читает через `ethereum-rpc.publicnode.com` / `base-rpc.publicnode.com`; `rpc[]` отдаёт только хост и имя переменной.
- Discovery (adapters `discoverPositions`): Aave v3 — `getUserReserveData` по всем резервам обеих сетей; Morpho — REST `vaults-v1|v2/users/:address/positions` (суммы проверяются как десятичные uint, иначе стадия падает); ERC-4626 — vault из `registry/venues.yaml`; ERC-20 — токены реестра. Пыль < $1 считается в `ignoredDust`. Тексты ошибок стадий только структурные (`safeErrorText`): ни URL RPC, ни текст чужого ответа в лог и прогресс не попадают.
- Конфиг пишется атомарно (временный файл + rename) с правами 0600; адрес в логах маскируется. Тот же guard Host/Origin/Sec-Fetch-Site/JSON и лимит тела; CORS разрешает `DELETE` для настроенных origin.
- CLI: `cli wallets list | add <address> [--label] | remove <id>`.
- Записи для тестов discovery: `fixtures/recorded/discover.json` с публичным известным адресом (Ethereum Foundation, в allowlist с источником); `allowlist-recorded.mjs` проверяет аргумент `user` у `getUserReserveData`.

## C-27 … C-37. ACCEPTED (оркестратор, этап 0 фазы 2, 2026-12-12): заморозка контракта фазы 2

Источник — `docs/phase2-spec.md` §8; ниже то, что вошло в `packages/schema`, и где реализация отступила от текста спецификации. Все новые поля аддитивные и опциональные (старые снимки в SQLite валидируются, тест `a snapshot without the phase-2 fields still validates`); движок пишет их всегда, когда реализует соответствующую часть. Сигнатуры ядра заморожены заглушками `core/src/{yield,breakeven,future,diff,replay}.ts` (бросают «not implemented»), экспорт `core/index.ts` только дополнен.

- **C-27 (A8).** `PositionApySchema` (общий для `Position.apy` и `PositionInput.apy`): `stated/base/reward` как раньше + `realized7d`, `realized30d` (`Num | null`), `realizedSource: "history" | "morpho-rest" | "archive" | null`, `kind: "yield" | "none" | "unknown"`, `withRewards: Num | null` — все `optional`. `RegistryVenue` += `llamaPoolId` (UUID, `LlamaPoolIdSchema`), `yieldSource: "fluid" | "maple" | "llama"`; `RegistryAsset` += `yield: "rebasing"`, `llamaPoolId`.
- **C-28 (A7).** `PendingEffectSchema` — дискриминированное объединение по `kind`: `supply-cap {market, fromUsd, toUsd}`, `relative-cap {market, from, to}`, `market-removal {market}`, `adapter-removal {adapter, markets}`, `timelock-change {note}`, `other {note}` (последние два — отдельные варианты одной формы вместо `kind: "timelock-change" | "other"`). `market` — ключ `MarketInput.key` во входах и NodeId рынка в снимке. `PendingInput` и `PendingChange` += `effect?`, `revocable?`.
- **C-29.** `Snapshot.projected?: ProjectionSchema { baseId, until, variant: "v" | "high", applied, notApplied, assumptions }`. Инвариант 8 в `checkSnapshotInvariants`: у `projected` снимка `Fact.asOf = snapshot.asOf` для всех фактов (проекция меняет состав, не время). Отступление: id будущего снимка — `{baseId}~future-{until без двоеточий}-{variant}` (два варианта не могут делить один id, а двоеточия в id снимков не используются).
- **C-30.** `ReferenceRatesSchema { usd: Record<chainIdString, Num> }`: `Snapshot.reference?`, `CollectInputs.reference?`. FactId `reference.usd.{chainId}`.
- **C-31.** В схеме: `RpcErrorKindSchema` (`http | jsonrpc | network | timeout | decode | no-archive`) и `archiveSourceId(chainId) = "archive:{chainId}"`. Тип `RpcErrorKind` в `packages/adapters/src/rpc.ts` пока не расширен — это делает поток engine (E2) вместе с классификатором.
- **C-32.** `RpcSource` += `publicHost?: boolean`, `archive?: boolean | null`.
- **C-33.** Новый `history.ts`: `TimelineResponse { points, positions?, exposure? }` (до `TIMELINE_MAX_POINTS = 2000` на ряд; `positions` только при `positions=1`), `SnapshotDiff { from, to, totals { value: ValueChange, unattributedUsd, withdrawableNow }, positions, exposure, structure, signals, exit }`, где `ValueChange { fromUsd, toUsd, deltaUsd, flowUsd, yieldUsd, priceUsd }` (части `null`, если у позиции нет цены доли), `unattributedUsd` — часть ΔV, не разложенная на flow/yield/price (добавленные/удалённые позиции, позиции без цены доли); `Schedule { everyMinutes (30…1440 | null), nextRunAt, lastRunAt }`, `ScheduleUpdate { everyMinutes }`. `ApiErrorCode` += `not_enough_history`. `API_ROUTES` += `timeline`, `diff`, `schedule`, `setSchedule` (PUT), `future`, `breakeven`, `replays`, `replayById`.
- **C-34.** `stress.ts`: `BreakEvenRequest` (как в спецификации; `months` — 1…3 значения из 1…36), `BreakEvenResult { snapshotId?, rows: BreakEvenRow[] }`, `BreakEvenRow { positionId, apyUsed {v, basis}, apyRef, premium, lgd: Range, monthsOfYield: Range | null, breakEvenYears {v, high} | null, thresholds [{months, v, high, reason?}], reason }`, `reason ∈ no-premium | no-loss | no-yield | never | not-modelled` (у порога — свой `reason: "never"`). `history.ts`: `FutureView { until, now: {id, asOf}, future {v, high}: Snapshot, diffV, diffHigh, applied, notApplied }`, `PendingRef { f, venueId, positionIds, description, executableAt, effect | null, reason? }`.
- **C-35.** `VenueInput` += `exitMechanism?: "instant" | "queue" | "limit-expansion"`, `exitLimits?: { withdrawableUsd, limitUsd, expandShare, expandSeconds }`.
- **C-36.** `totals.realizedApy?`, `totals.realizedCoverageShare?`; смысл `apyCoverageShare` меняется (знаменатель — доходные позиции, `apy.kind ≠ "none"`) — реализует engine (E1), демо пересоберётся его `fixtures-check --write`.
- **C-37 (A9).** Новый `replay.ts`: `ReplayRules` (правила с `origin: "phase-1" | "phase-2"` и `originNote`, сценарий, синтетический депозитор, `firstFlag { minSeverity, onlyListedCodes: true }` — флагом считается только сигнал из списка правил с тяжестью ≥ `minSeverity`, иначе тривиальные сигналы вроде `concentration` однохранилищного портфеля срабатывали бы на t0), `ReplayManifest` (спецификация набора, `rulesCommit`), `ReplayEvent`, `ReplayFrame { index, vault, t, blocks, inputs: CollectInputs }`, `ReplayResult` (§6.5; отступление: у кадра есть `vault`, потому что кадры двух vault идут разной частотой и показываются вкладками), `ReplayDataset { manifest, rules, events, result | null }` для `GET /api/replays/:id`, `ReplayListResponse`. Id набора — имя каталога, `^_?[a-z0-9-]+$` (ведущий `_` — синтетический пример). `ChainIdSchema` += `42161`; для живого сбора — `LIVE_CHAIN_IDS`, `LiveChainIdSchema`, `isLiveChainId`: `apps/server/src/rpc.ts` (`CHAINS`, `PUBLIC_RPC`) и `DISCOVERY_CHAINS` типизированы `LiveChainId`, RPC-запрос для 42161 в сервере — `null`; `createRpcClient` и `CHAIN_SLUG` знают Arbitrum (нужно рекордеру повтора); `chainLabel(42161) = "Arbitrum"`. `VenueInput.lostAssetsUsd?`, `CollectInputs.marketPrices?` (ключ `{chainId}:{address}`). `biome.json` не форматирует `fixtures/incidents` (генерируемые данные, как `fixtures/demo`).
- **JSON Schema.** `PUBLIC_SCHEMAS` += `TimelineResponse`, `SnapshotDiff`, `Schedule`, `ScheduleUpdate`, `FutureView`, `BreakEvenRequest`, `BreakEvenResult`, `ReplayManifest`, `ReplayRules`, `ReplayEvent`, `ReplayFrame`, `ReplayResult`, `ReplayDataset`, `ReplayListResponse` (`pnpm --filter @lookthrough/schema json-schema`).
- **Демо (§10.1).** `inputs.json`: `effect` у pending Hightide (`supply-cap` 40M → 60M, `revocable`), `reference.usd` 0.045 для обеих сетей, `realized30d` 0.049 (Steakhouse) и 0.071 (Hightide) с `realizedSource: "history"`, `apy.kind` у всех позиций (wstETH — `unknown`, USDC на Base — `none`); новые факты — `fixture`. `snapshot.json` пересобран `fixtures-check --write`: добавились только новые поля `apy` и факты, стресс-фикстуры не изменились (`yusd-collapse` 5536.00 / 8000.00). Новые пресеты (прогон ядра): `cbbtc-drop-20` — `bound`, 0 / 0 / 1,139.53; `aave-oracle-freeze` — `not-modelled`, 0 / 0 / 0, `notModelledUsd` 30,000 (`pooled-oracle` ×2, `exit-order`). Контрольные фикстуры `history/day-{1..7}.json`, `future/{v,high}.json`, `future/diff-high.json`, `breakeven/yusd-collapse{,.request}.json` и синтетический набор `fixtures/incidents/_example/` пишет `scripts/demo-phase2-stubs.mjs` (ручной расчёт §3.3/§4.3 на ядре фазы 1); после E3–E5/E7 их перезаписывает `fixtures-check --write`, расхождение решается по формулам спецификации.
- **Расхождения с эталонами спецификации.** (1) §3.3 считает break-even по `stated` 0.118, но §10.1 даёт Hightide `realized30d = 0.071`, а §3.1 ставит органику первой. По формулам фикстура получила `apyUsed 0.071 (realized30d)`: `premium 0.026`, `monthsOfYield 46.78` (high 67.61), `breakEvenYears 10.65` (high 15.38), порог N=12: `0.3053` (high `0.0851`); при `stated` прогон ядра подтверждает §3.3 (`0.4183`, 28.15 мес., 3.79 года). Тексты §9.3 и e2e (3) §10.2 («28 months», «once every 3.8 years», «42%») верны только для `stated` — решение за web/engine: либо e2e на новые числа, либо `includeRewards`/выбор базиса. (2) Верхний порог: скачок C-07 наступает при `x > 0.085` строго, округление вверх даёт `0.0851`, а не `0.0850` (в пределах допуска 1e-4). (3) §4.3 подтверждён: экспозиция на yUSD-demo $8,000 → до $15,000, стресс `yusd-collapse` на будущем `high` — $10,380 / $15,000.

## C-37a. ACCEPTED (оркестратор, 2026-12-16): компактный результат повтора

- `expected.json` набора — `ReplayExpected`: выходы `runReplay` (`firstFlags`, `outcome`, `leadTime`, `misses`), число кадров и `resultSha256` (sha256 полного `ReplayResult` в JSON одной строкой). Полные снимки кадров не хранятся: `pnpm replay:check` пересчитывает их и сверяет хэш.
- Новый `view.json` — `ReplayView { datasetId, resultSha256, frames: ReplayViewFrame[] }` (ядро `replayView`): на кадр `vault`, `t`, `blocks`, `level`, сигналы без текста (`code`, `category`, `severity`, `title`, `nodeId`), `totals.valueUsd/withdrawableNowUsd`, позиция (`id`, `sharePrice`, `valueUsd`), стресс (`totalLossUsd`, `totalLossShare`, `resultKind`). Сверяется `replay:check` побайтно.
- **Меняется** `ReplayDataset.result`: теперь `ReplayDatasetResult` — выходы из `expected.json` и кадры из `view.json` (`GET /api/replays/:id`, источники `local`/`fixture`). `ReplayResult` как выход `runReplay` не меняется.
- `frames/*.json` наборов не хранятся в git (`.gitignore`): `replay:check` пересобирает их из `recorded.json.gz` без сети, если каталога нет.
