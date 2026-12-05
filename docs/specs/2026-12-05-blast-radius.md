# Spec: Blast Radius (requirements and design decisions)

> Status: implemented (2026-12-05). Input for `planner`; implementation plan: [../plans/2026-12-05-blast-radius-plan.md](../plans/2026-12-05-blast-radius-plan.md). Prepared by the `brainstorm` agent (read-only). This is a description of requirements and decisions, not a task plan; tasks, globs and waves come from `planner`.
> Scope: server, client, mcp. Prior PRs (FR-11) ship in the same PR as a separate wave.

## 1. Контекст і мета

`repo-intel` уже будує в Postgres символи, посилання, імпортний граф, `file_rank` і `file_facts` (ендпоінти, крони). Фасад `getBlastRadius` існує, але його ніхто не викликає. У UI є лише i18n-ключі, MCP `get_blast_radius` — заглушка.

Мета: на вкладці Overview PR показати карту впливу. Змінені символи, їхні прямі викликачі як `file:line` (клік веде на GitHub), HTTP-ендпоінти й крони, що від них залежать. Неповний індекс позначається окремо з причиною. Ту саму карту Claude Code отримує через `devdigest-mcp`. Основний сценарій детермінований, без LLM, читає лише готовий індекс.

### Обмеження
- Стек: Fastify 5 + Drizzle + Zod 3 (`server`), Next 15 + TanStack Query + next-intl (`client`), `mcp` на Zod 4 і не імпортує `@devdigest/shared`.
- `server/src/vendor/shared` і `client/src/vendor/shared` — окремі копії. `brief.ts` і `review-api.ts` зараз ідентичні, тримати байт-у-байт. `adapters.ts` вже відрізняється.
- Local-first: без GitHub-токена blast працює, Prior PRs деградує.
- Процес:
  - PR лише у форк `MaxDMT16/dev-digest` (`origin`, `gh pr create --repo MaxDMT16/dev-digest`), ніколи в upstream.
  - Опис PR пишеться **виключно англійською**. Він містить опис реалізації і хто з субагентів що зробив: `brainstorm` (документ вимог/дизайну) → `planner` (план) → `implementer-backend` / `implementer-ui` → рев'юери.
  - Перед PR `/pr-self-review`.
  - Medium+ → спершу spec. Один spec у `docs/specs/` (за рішенням користувача; це цей файл), `server/specs/`, `client/specs/`, `mcp/specs/` і `e2e/docs/specs/` лише посилаються на нього.
  - Після роботи `/engineering-insights` (server, client, mcp).
  - Conventional Commits.

## 2. Уточнені вимоги

### Must — функціональні
| ID | Вимога | Критерій приймання |
|---|---|---|
| FR-1 | Блок "Blast radius" на Overview, праворуч від Intent (на вузькій ширині під ним) | `section` із заголовком `brief.block.blast`; RTL-тест через role/text |
| FR-2 | Підсумок: symbols · callers · endpoints · crons + перемикач Tree/Graph | Числа з відповіді роуту; ендпоінти й крони унікальні по всіх символах; підписи з `blast.stat.*` |
| FR-3 | Під символом: `name()`, кількість викликачів, `file:line`, чіпи ендпоінтів (синій) і окремо крони (бурштиновий) | Тест на фікстурі з 2 символами (4 і 2 викликачі) |
| FR-4 | Клік `file:line` відкриває цей рядок на GitHub у новій вкладці | `https://github.com/{owner}/{repo}/blob/{ref}/{file}#L{line}`, `target=_blank`, `rel="noopener noreferrer"`; будує `githubBlobUrl` (`client/src/lib/github-urls.ts:24-37`); ref — див. D6 |
| FR-5 | Порожні стани | Є символи, але 0 викликачів → `blast.noDownstream`; немає змінених символів → окремий новий ключ |
| FR-6 | Позначка "індекс неповний" з причиною, окремо від порожнього стану | `degraded:true` → бейдж + текст причини (`index_partial`, `no_data`, `flag_off`, `index_failed`, `repo_too_large`) |
| FR-7 | Роут `GET /pulls/:id/blast-radius` | 200 валідується `BlastRadius`; невідомий PR або чужий workspace → 404 |
| FR-8 | MCP `get_blast_radius` повертає ту саму карту | Виклик роуту через `resolveRepo → resolvePull → API`; короткий опис "коли викликати"; пласкі аргументи `repo`, `pr` з `.describe()`; ≤25 000 символів із `truncated`; `pr_not_found` з наступним кроком; `readOnlyHint:true` |

### Must — технічні
| ID | Вимога | Критерій |
|---|---|---|
| NFR-1 | Читання готового індексу, без парсингу | Лог `blast: read index sha=… status=… symbols=N callers=M`; unit: не викликаються `codeIndex.*`, parse, `readContainedFile`, `git.*` |
| NFR-2 | Відповідь валідується `BlastRadius` | `response: {200: BlastRadius}` (як `smart-diff/routes.ts:20`) |
| NFR-3 | Мапінг плаский callers → згруповані downstream — юніт-тест | Чиста функція без БД: групування, дедуп, ліміт на символ, атрибуція endpoints/crons, сортування, self-file |
| NFR-4 | Без LLM | Роут не торкається `container.llm`; `summary` детермінований |
| NFR-5 | Файл оголошення не потрапляє у викликачі символу | Явний фільтр `caller.file !== symbol.file` + тест |
| NFR-6 | Ліміти з `constants.ts` | `MAX_CALLERS_PER_SYMBOL=20` (`repo-intel/constants.ts:30`), `BFS_DEPTH=2` (`:49`); обрізання **на символ**; у `client/` немає літералів |
| NFR-7 | `degraded` і `reason` доходять до UI | `partial` → `index_partial`; `failed` → `index_failed`; flag off → `flag_off`; немає індексу → `no_data` |
| NFR-8 | Ізоляція workspace | `pullInWorkspace` (шаблон `smart-diff/repository.ts:10-16`) |

### Should
| ID | Вимога |
|---|---|
| FR-9 | Символи згортаються/розгортаються (`aria-expanded`, за замовчуванням розгорнуті) |
| FR-10 | Перемикач Tree/Graph (`blast.view.*`), Graph у три колонки (символ → викликачі → ендпоінти/крони) + легенда, `graph.empty`, `graph.ariaLabel` |
| FR-11 | Згортаний "Prior PRs touching these files" з лічильником; контракт `PrHistory` (`brief.ts:91-105`); без токена — degraded-текст; поточний PR не входить |
| FR-12 | Крони окремо від HTTP (`crons_affected`, окремий колір і група) |
| FR-13 | Символи за rank (D13) |
| FR-14 | Кнопка Resync поряд із degraded → `POST /repos/:id/resync`; після завершення blast перезапитується; disabled у польоті |
| FR-15 | Усі підписи з `client/messages/en/blast.json` (як `prReview.json`) |

### Неоднозначності й прийняті припущення
1. "Змінені символи": символи, чий `[line,endLine]` перетинається з old-side hunks `pr_files.patch`; без patch — усі символи файлу.
2. "Глибина 2": список `file:line` — прямі викликачі; ендпоінти й крони атрибутуються з файлів хопів ≤ `BFS_DEPTH`.
3. "Справжні викликачі" на тестовому PR: сідований `acme/payments-api` має `clonePath: null` і порожній індекс, `ratelimit.ts` там новий файл. Must-1 приймається вручну на реальному репо; для e2e — сід детермінованих рядків repo-intel.
4. Номери рядків викликачів прив'язані до `last_indexed_sha` (гілка за замовчуванням), а не до head PR.
5. Підпис крону — значення з `extractCrons` як є (cron-вираз або `job:<kind>`), без "олюднення".
6. "Та сама відповідь" у MCP = ідентичні дані; MCP може обрізати хвіст (`truncated:true`).
7. "Callers" у підсумку = унікальні пари `(file, enclosing symbol, viaSymbol)`.
8. Prior PRs у MCP не входять.
9. `file_rank` на рівні файлу — потрібне правило сортування символів (D13).

## 3. Що вже є в репо і чого бракує

**Контракти** (`server|client/src/vendor/shared/contracts/brief.ts`):
- `:43-71` — `ChangedSymbol`, `BlastCaller`, `DownstreamImpact`, `BlastRadius`; `:91-105` — `PrHistoryItem`, `PrHistory`; `:143-148` — `PrBrief` (ніде не використовується).
- Бракує: `degraded`, `reason`, `ref_sha`, `file` та `kind` у `DownstreamImpact`, `callers_total`. Немає контракту відповіді для Prior PRs з degraded.

**Фасад repo-intel** (`server/src/modules/repo-intel/`):
- `service.ts:220-304` `getBlastRadius`: спершу `tryPersistentBlast` (`:315-391`), інакше ripgrep/clone-fallback (`:244-294`) — порушує NFR-1.
- Проблеми persistent-шляху:
  - `null` для статусів не `full|partial` → падіння у fallback;
  - `degraded:false` навіть для `partial` (`:338`, `:389`);
  - ліміт глобальний (`:386`);
  - немає self-file фільтра;
  - `factsByFile` лише для хопу 1.
- `repository.ts:503-531` `getResolvedCallers` — `INNER JOIN file_rank` (`:517-523`): при порожньому `file_rank` викликачі мовчки зникають. Також `:534-549` `getFileFacts`, `:486-500` `getSymbolRows`, `:205-239` `tryGetIndexState` (`partial` не degraded).
- `types.ts:27-32` `DegradedReason`; `:63-87` `BlastCallerRow`, `BlastResult`.
- `pipeline/full.ts` — facts записуються при індексації; при soft budget граф/rank/facts пропускаються, статус `partial`, явного `reason` у stats немає.
- `routes.ts:32-65` — `GET /repos/:id/index-state`, `POST /repos/:id/resync` (завжди 202).
- Модуль `blast` не існує, хоча `server/src/modules/index.ts:24-26` його згадує. Шаблон: `modules/smart-diff/*`.

**GitHub / git** (для Prior PRs):
- `GitHubClient` (`vendor/shared/adapters.ts:143-167`) не має методів історії файлу чи PR за комітом (NOT FOUND). Реалізація — `server/src/adapters/github/octokit.ts`.
- Клон shallow (`CLONE_DEPTH=1`), `pull_requests` без `merged_at`, `pr_files` лише для відкритих PR.

**Клієнт:**
- `blast.json` і `brief.json` мають частину ключів. Бракує: degraded-бейдж і причини, Resync, порожній стан без символів, помилка/retry, "+N more", легенда графа, мітка крону, тексти Prior PRs.
- `OverviewTab.tsx` — лише `IntentPanel` і Description; компонента Blast немає, пропси без `repoId`/`repoFullName`.
- Готові, але невикористані хуки: `lib/hooks/repo-intel.ts:31-49` (`useRepoIntelStatus`, `useResyncRepoIntel`).
- Шаблони: `lib/api.ts:76-77`, `lib/hooks/smart-diff.ts:10-20`. Бібліотеки графів немає (`mermaid`, `recharts` є).

**MCP:**
- `mcp/src/tools/get-blast-radius.ts` — заглушка (`notImplemented`, `TODO(blast-radius)`).
- Порт `ports/devdigest-api.ts:17-34` має 8 методів, blast серед них немає.
- Шаблон: `tools/get-findings.ts:88-180`. Помилки: `domain/errors.ts`; адаптер мапить 404 → `apiValidation`, 429 → текст про "review starts".
- Spec MCP відносить blast до non-goals (`mcp/specs/2026-12-04-devdigest-mcp-server.md:23,73,101-102,129`) — оновити.
- Зачіпає тести: `mcp/test/tools-basic.test.ts:90-101`, `errors.test.ts:22,50`, `smoke/stdio.smoke.test.ts:226-227`, `smoke/tools-list.snapshot.json:209`, `http-adapter.test.ts:184` (whitelist).

**e2e / CI:** є `e2e/specs/10-pr-overview.flow.json` (Intent), flow для blast немає. `paths:` фільтри CI не змінюються, якщо нових міжпакетних імпортів немає.

## 4. Рішення та рекомендації

| # | Рішення | Рекомендація | Альтернативи (чому ні) |
|---|---|---|---|
| D1 | Де мапінг callers → downstream | **A.** Новий `server/src/modules/blast/` (routes → service → чистий helpers) | B — змішує шари; C (клієнт) — ламає NFR-2/6 і паритет із MCP |
| D2 | Читання індексу | **A.** Виправити persistent-шлях фасаду + режим "лише індекс": ліміт на символ, `partial` → degraded, `failed/flag_off` без fallback, self-file фільтр, `LEFT JOIN file_rank` | B — обхід фасаду; C — перепарсинг і втрата degraded |
| D3 | "Змінені" символи | **B.** Перетин з old-side hunks, fallback на всі символи файлу | A — шум; C — перепарсинг |
| D4 | Глибина 2 | **B.** Хоп 2 через `getResolvedCallers`; список лише прямі, ендпоінти/крони з хопів ≤2 | A — ігнорує `BFS_DEPTH`; C — хибні ендпоінти |
| D5 | Контракт | **A.** Розширити `BlastRadius` полями `.optional()/.nullish()` (без `.default()`): `degraded`, `reason`, `ref_sha`, `file`, `kind`, `callers_total`; синхронно в обох копіях | B — незручно для вкладених полів; C — дублює |
| D6 | Ref для посилання | **C.** `last_indexed_sha`, fallback `head_sha` | A (head) — рядок може не збігтися |
| D7 | Degraded | **A.** Лише індекс; порожня валідна карта + справжня причина | B — порушує NFR-1; C — помилка ламає local-first |
| D8 | `summary` / LLM | **A.** Детермінований шаблон, без LLM | B — вартість без потреби |
| D9 | Graph | **A.** Власний SVG/CSS у три колонки | B (mermaid) — важко тестувати і клікати; C (xyflow) — нова залежність + lockfile pnpm 11 |
| D10 | Prior PRs | Окремий `GET /pulls/:id/history` (`PrHistory` + degraded), GitHub REST (`commits?path=` + `commits/{sha}/pulls`; або GraphQL — схему не перевіряли), in-memory TTL-кеш за `(prId, head_sha)`; ліміти F≤10 файлів, K≤5 комітів | Локальні таблиці — неповні; `git log` — shallow клон; той самий роут — blast залежав би від мережі |
| D11 | MCP | **A.** 9-й метод порту `getBlastRadius(prId)` → роут; `fitToBudget`; оновити spec і snapshot | B (generic `request()`) і C (імпорт сервера) заборонені правилами пакета |
| D12 | Дані для демо/e2e | **A+B.** Сід repo-intel для `acme/payments-api` (e2e) + ручне приймання на реальному репо | Лише B — e2e без покриття; перевірити вплив сіду на flows 08/09 |
| D13 | Сортування за rank | **A.** `max(rank)` викликачів DESC → `callers_total` DESC → `name` ASC | B — однакові ранги; C — ігнорує rank |

### Рекомендований зріз
`modules/blast` з `GET /pulls/:id/blast-radius`, що читає лише готовий індекс через виправлений фасад. Мапінг — чиста функція з тестами, ліміти з констант, `summary` без LLM, degraded чесно проходить далі. Клієнт: `BlastRadiusPanel` праворуч від Intent, Tree за замовчуванням, власний SVG Graph, посилання через `githubBlobUrl` з `ref_sha`, Resync через наявні хуки, тексти з `blast.json`. MCP: 9-й метод порту → той самий роут + `fitToBudget`. Prior PRs — окремий роут і can-be-later хвиля (should).

## 5. Out of scope
- Символи й викликачі, додані самим PR (індекс відображає гілку за замовчуванням).
- "Олюднення" cron-виразів.
- Хоп 2 як окремі рядки `file:line`.
- Prior PRs у MCP.
- LLM-summary.
- Персистентний кеш blast.
- Зміни в `reviewer-core`.
- Нові таблиці/міграції.
- Поглиблення клону.

## 6. Ризики та гочі
1. Дві копії `vendor/shared`: `brief.ts` і `review-api.ts` — байт-у-байт; новий метод `GitHubClient` редагується лише в серверному `adapters.ts`.
2. `.default()` у контракті ламає літерали в тестах (`server/INSIGHTS.md:12`) — лише `.optional()/.nullish()`; grep літералів `BlastRadius` у `test/`.
3. Поля з `.max(N)` + дані з репо: обрізати до серіалізації, інакше роут стабільно віддає 500.
4. `INNER JOIN file_rank` мовчки губить викликачів при `partial`.
5. `pnpm typecheck` не перевіряє `test/`; зміну сигнатури фасаду ловлять `*.it.test.ts` (фейк у `conventions.it.test.ts:44`, `repo-intel-facade-degraded.test.ts:54-60`).
6. `src/adapters/depgraph/index.ts` містить NUL-байти — аудит імпортів через `rg -a`.
7. Lockfile клієнта під pnpm 11: нових залежностей не додавати; запускати `./node_modules/.bin/tsc` і `vitest`; перед комітом `git diff --stat -- pnpm-lock.yaml` порожній.
8. i18n у тестах: передавати `{ blast, brief }`; `ErrorState` має захардкоджений Retry.
9. MCP-контракт публічний: оновити `tools-list.snapshot.json` свідомо; `structuredContent` не класти в error-результати; `listPulls` синхронізує PR (побічний ефект), `readOnlyHint:true` лишається.
10. MCP-помилки: 404 → `apiValidation` ("MCP bug"), 429 → текст про "review starts" — для blast вводить в оману.
11. Розбіжність sha індексу і head PR (D6).
12. Сід repo-intel зачіпає `getConventionSamples` — перевірити flows 08/09.
13. Spec-правило: один spec у `docs/specs/`, посилання з індексів `server/specs/`, `client/specs/`, `mcp/specs/`, `e2e/docs/specs/`; оновити non-goals у MCP spec.
14. CI `paths:` не змінюються без нових міжпакетних імпортів.

## 7. Відкриті питання (закриті 2026-12-05)
> Рішення: ref = `last_indexed_sha` з fallback `head_sha`; глибина 2 = D4-B; Prior PRs у цьому ж PR окремою хвилею; `MAX_BLAST_CALLER_ROWS` = 5000 (захист від зчитування всіх рядків викликачів; при досягненні `callers_total` — нижня оцінка); `errors.notImplemented` у MCP видаляється разом із тестами; сід `acme/payments-api` лишається без змін; індексні посилання на цю спеку додаються й у `server/specs/README.md`, `e2e/docs/specs/README.md`; ручне приймання на реальному репо виконує користувач (не частина PR; в описі PR зазначається, чи виконано).

1. Ref посилань: підтвердити `last_indexed_sha` з fallback на `head_sha` (замість суворого "head PR").
2. Реальний репо і PR (зміна наявного спільного хелпера) для приймання must-1.
3. ~~Prior PRs~~ — **вирішено користувачем:** у цьому ж PR, окремою хвилею (потрібен новий метод `GitHubClient`; планер ставить її після хвиль blast-ядра).
4. Підтвердити трактування глибини 2 (D4-B).

## 8. Стратегія верифікації
- **Сервер unit:** мапінг (групування, дедуп, ліміт на символ, self-file, атрибуція, сортування); перетин символів з hunks; фасад "лише індекс" (нуль викликів parse/git; `partial/failed/flag_off/no_data`); детермінований `summary`.
- **Сервер integration (`*.it.test.ts`):** `GET /pulls/:id/blast-radius` → `BlastRadius.parse`; 404; сценарій хелпера (≥2 викликачі, ≥1 ендпоінт, крон окремо); лог читання індексу; `GET /pulls/:id/history` без токена → degraded, не 500.
- **Клієнт (RTL):** підсумок, згортання, `href` з `ref_sha`, порожні стани, degraded + Resync, Graph, відсутність англійських літералів.
- **MCP:** unit на FakeDevDigestApi (успіх, `repo_not_found`/`pr_not_found`, `fitToBudget` ≤25k), whitelist-тест адаптера, stdio smoke + snapshot, `readOnlyHint:true`, `npm run check:boundaries`.
- **e2e:** flow на сідованому #482 (без LLM): блок, символи, `file:line`, чіп ендпоінта.
- **Ручне приймання must-1:** реальне проіндексоване репо; ≥2 викликачі, ≥1 ендпоінт; клік відкриває правильний рядок; `get_blast_radius` у Claude Code дає ті самі дані.
- **Процес:** spec погоджено; `/pr-self-review`; PR у `MaxDMT16/dev-digest` з ролями субагентів; `/engineering-insights`.

## Ключові файли
- `server/src/modules/repo-intel/{service,repository,constants,types}.ts`, `routes.ts`
- `server/src/vendor/shared/contracts/brief.ts` і `client/src/vendor/shared/contracts/brief.ts`
- `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/OverviewTab.tsx`
- `client/src/lib/{github-urls.ts,api.ts,hooks/repo-intel.ts}`, `client/messages/en/blast.json`
- `mcp/src/tools/get-blast-radius.ts`, `mcp/src/ports/devdigest-api.ts`, `mcp/specs/2026-12-04-devdigest-mcp-server.md`

## Next step
spec-worthy → передати `planner`.

Цей файл — єдина спека (за вказівкою користувача лежить у `docs/specs/`, а не в `<package>/specs/`). `client/specs/` і `mcp/specs/` лише посилаються на нього, а `mcp/specs/2026-12-04-devdigest-mcp-server.md` оновлюється (blast більше не non-goal). Далі — `planner` з цим документом як входом.

## Implementation decisions (addendum)
- Details of the design, tasks T1-T13 and waves: see the plan file linked in the header.
- `MAX_BLAST_CALLER_ROWS = 5000` in `repo-intel/constants.ts` bounds raw caller rows read per query; the per-symbol cap (20) is applied after grouping.
- `errors.notImplemented` and its tests are removed from `mcp/`.
- Seed stays on `acme/payments-api` (fixture in the plan). Real-repo acceptance (`MaxDMT16/dev-digest`, PR to be chosen) is a manual step done by the user; PR #13 is an example of the empty state (new files only).
