# Study 11: Multi-Hop Workspace Alias, Facade-Method Scoring & Env-Failure Driver Fallback

**Wave 5 — Priority 1 Research Study**  
**Status:** Complete — **`advance` on `deepseek/deepseek-flash` (`4/8 -> 8/8 = 100%`, `6/6` 3-hop SQLite suites surfaced, `0/2` Commander fixture leaks)**; **`retire` on `meta/muse-ember-1.1` (`6/8 -> 6/8`: `+2` real `F -> P` rescues on `wa-01`/`wa-05`, `0` `P -> F` failures, `fixLeaks 2 -> 0`, offset by `2` turn-cap cutoffs `P -> C` at 27 turns when Ember spent turns investigating the un-demoted `ECONNREFUSED` Mongo suite in the 4-file shortlist)**.

---

## 1. Motivation (Microbenchmark 004 `DS MikroORM` & `DS Commander`)

Direct audit of `src/adapters/pi/rothermel-verify.mjs` (`c87cd045`) against `run-2026-12-30-3` uncovered four coupled gaps:
1. **3-hop workspace package blind spot:** `LOCAL_FROM` (`L22-25`) only matched leading-dot relative imports (`\.`). In MikroORM, `tests/features/entity-manager/EntityManager.sqlite.test.ts` imports `@mikro-orm/sqlite`, which traverses a **3-package transitive chain** (`@mikro-orm/core -> @mikro-orm/sql -> @mikro-orm/sqlite`).
2. **Public facade-method gap:** `RollbackJournal` is a newly created internal helper wired into `UnitOfWork.ts`; public integration tests never import `RollbackJournal` directly — they call `.rollback()` / `.transactional()` on `EntityManager`. Across all `46` `*.sqlite.test.ts` files in MikroORM, only `3` call `.rollback()` or `.transactional()`.
3. **JS/TS `git diff` enclosing-method blind spot (discovered during initial run):** Editing the body of an existing method (`rollback() {`) leaves its signature line unchanged, and `git diff`'s `@@` header in JS/TS prints `export class UnitOfWork {` rather than `rollback()`. Walking backward in the source file from modified line numbers to find the enclosing method declaration is required to populate `facadeMethods` (`['track', 'rollback', 'persist', 'transactional']`) and rank `EntityManager.sqlite.test.mjs` **#1 out of 39 suites**.
4. **Suffixed fixture dir leakage:** `isRunnableJsTestFile` (`L42-48`) missed `tests/fixtures-extensions/pm.js` in Commander `T55`.

---

## 2. Offline Replay Gate (`check.mjs`)

[`prototype/workspace-alias-selector.mjs`](./prototype/workspace-alias-selector.mjs) is QuickJS-safe (`existsSync`, `lstatSync`, `readdirSync`, `readFileSync`, `execFileSync` only).

### Verified Offline Gates (`node research/interventions/workspace-alias-and-driver-fallback-selection/check.mjs`)
- **46-suite MikroORM-scale 3-hop replay (`@mikro-orm/core -> @mikro-orm/sql -> @mikro-orm/sqlite`):**
  - Stock dot-only selector: **0** SQLite suites surfaced.
  - Enhanced selector (with `MongoServerSelectionError` demoting `mongo`): surfaces **`tests/features/entity-manager/EntityManager.sqlite.test.ts`**, `transaction-propagation.sqlite.test.ts`, and `rollback-pending.sqlite.test.ts` in the top-8 shortlist with **0 hardcoded filenames** and demotes `EntityManager.mongo.test.ts`.
- **Commander fixture control:** Stock legacy leaks `tests/fixtures-extensions/pm.mjs`; strict selector excludes `fixtures-extensions/`, `helpers-cli/`, `testdata-extra/` while keeping real `tests/cli.test.mjs`.
- **Chi Go-only control:** **`0`** spurious JS/TS alerts.
- **Blinded tasks:** `8/8` neutral `ws-*` repos audited.

---

## 3. Blinded Paired Build Trial (`32` Episodes)

- **Tasks (`tasks.mjs`):** `6` three-package workspace monorepos (`@orm-*` `core -> sql -> sqlite`) with `36` sibling feature `*.sqlite.test.mjs` directories, `1` local `tests/features/transactions/basic.sqlite.test.mjs`, `1` `ECONNREFUSED` `EntityManager.mongo.test.mjs`, and `1` pre-existing passing downstream `tests/features/entity-manager/EntityManager.sqlite.test.mjs` exercising an enumerable computed getter + read-only id on rollback; plus `2` Commander-style fixture controls (`wa-07`, `wa-08`).
- **Stock calibration pilot:** `4/8 (50.0%)` (`Ember 2/4`, `DeepSeek 2/4`, `0` cutoffs, `$0.04435`).

### Results ([`trials/brownfield-blinded-workspace-alias/result.json`](./trials/brownfield-blinded-workspace-alias/result.json))

| Model | Arm | Pass | 3-Hop Workspace (`wa-01..06`) | Target SQLite Surfaced | Fixture Controls (`wa-07..08`) | Fixture Leaks | Turns | Cutoffs | Spend | Decision |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `deepseek/deepseek-flash` | `stock-dot-only-selector` | `4/8` | `2/6` | `0/6` | `2/2` | `2` | `55` | `0` | `$0.04279` | — |
| `deepseek/deepseek-flash` | **`workspace-alias-facade-fallback-selector`** | **`8/8`** | **`6/6`** | **`6/6`** | **`2/2`** | **`0`** | `73` | **`0`** | `$0.06347` | **`advance` (`+4` net, `0` reg)** |
| `meta/muse-ember-1.1` | `stock-dot-only-selector` | `6/8` | `4/6` | `0/6` | `2/2` | `2` | `120` | `0` | `$0.02929` | — |
| `meta/muse-ember-1.1` | `workspace-alias-facade-fallback-selector` | `6/8` | `4/6` (`+2` `F->P`, `2` `P->C`) | `5/6` | `2/2` | **`0`** | `148` | `2` | `$0.03303` | `retire` (cutoff drag from external-DB suite) |

Total trial spend: **`$0.16857`** across `32/32` episodes (`0` invalid).

---

## 4. Key Findings & Graduation Guidance

1. **DeepSeek Flash (`4/8 -> 8/8`, `advance`):** Every single omitted 3-hop SQLite regression was surfaced (`6/6`), verified, and fixed (`6/6`), while Commander fixture leaks dropped `2 -> 0` with `0` cutoffs.
2. **Actionable Finding From Ember's `2` Cutoffs (`wa-03`, `wa-06`):**
   - Ember actually gained `+2` real `F -> P` rescues (`wa-01`, `wa-05`) and had `0` `P -> F` behavioral failures — its only two losses were `27`-turn cutoffs because `EntityManager.mongo.test.mjs` appeared #3 in the initial 4-file shortlist *before* any `ECONNREFUSED` was observed, and Ember spent turns troubleshooting Mongo connectivity!
   - **Production refinement for `src/adapters/pi/rothermel-verify.mjs`:** Always rank **local/in-memory/SQLite driver suites strictly ahead of external-DB suites (`mongo`/`postgres`/`mysql`) by default** (not only after observing `ECONNREFUSED`) and cap the first-green shortlist to the top 2–3 highest-facade-hit local suites!
3. **Implementation detail proven essential:** Walking backward in modified JS/TS files from `git diff -U0` changed line numbers to extract the enclosing method declaration (`rollback()`) is required so `facadeMethods` is populated even when the method signature line itself was not edited.

---

## 5. Reproduction

```bash
node research/interventions/workspace-alias-and-driver-fallback-selection/check.mjs
TRIAL_CONCURRENCY=4 node research/interventions/workspace-alias-and-driver-fallback-selection/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/workspace-alias-and-driver-fallback-selection/runner.mjs
node research/interventions/workspace-alias-and-driver-fallback-selection/analyze.mjs
```
