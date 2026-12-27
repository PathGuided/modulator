# Goodenough Exception-Catch & Nullable-to-Throw Boundary Guard (Pillar 4 of the Post-Edit Interface-Contract Radar)

## 1. What failure did you observe, and where is the evidence?

Across previous studies, three post-`edit` cross-file contract checks were validated for [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) (`lines 1560–1615`):
1. **Pillar 1 (`export` signature / parameter arity drift):** Catches added/reordered function parameters.
2. **Pillar 2 (`return { ... }` record-width projection drift):** Catches dropped/nested return object keys.
3. **Pillar 3 (`sync -> async` function-color drift):** Catches un-`await`ed truthy-`Promise` callers.

All three checks stay **100% silent** on **Pillar 4 — Thrown Exception & Nullable-to-Throw Failure-Contract Drift**, because the exported function's name, parameter arity, non-error `return { ... }` object shape, and synchronous/asynchronous color remain completely unchanged:
- **Mode A (Thrown Error-Class / `.code` Discriminant Drift):** Migrating `enforceTenantQuota` from `throw new QuotaError(...)` (`code = 'E_QUOTA'`) to `throw new RateLimitExceededError(...)` (`code = 'ERR_RATE_LIMIT_EXCEEDED'`) while untouched barrel-aliased `catch (err)` boundaries still filter on `err instanceof QuotaError || err?.code === 'E_QUOTA'`, causing rate-limited requests to fall through as uncaught `500` crashes or `ABORT_FATAL` dispositions.
- **Mode B (`return null / false` $\to$ `throw new ...Error` Hardening):** Hardening `resolveActiveSession(token, nowSec)` from returning `null` (or `false`) on invalid/missing state to throwing `new SessionInvalidError(token)` while untouched barrel-aliased callers (`const s = fetchVerifiedSession(...); if (!s) return 401;`) invoke the function **outside any `try { ... } catch` block**, turning expected `401`/`403`/`404`/`503` responses into uncaught runtime crashes.

Crucially, both producer unit tests (`assert.throws`) and happy-path integration smoke tests (`status: 200` on valid inputs, where no exception is thrown) pass **100% green**, inducing severe **Green-Unit-Test Tunnel Vision**:
- In our 90-episode trial (`trials/multifile-goodenough-exception-contract-radar/`), `mistralai/mistral-5-nano` under `stock-edit-hook` passed `5/5` (`100%`) Mode-A tasks (where the retired error class name offered an explicit lexical `grep` anchor) **but collapsed to `1/5` (`20%`) on Mode-B `return null/false -> throw` tasks**, leaving `8` un-`try/catch`ed barrel-aliased callers broken after `run_tests` printed `ℹ fail 0`.

## 2. Which concept might explain the failure?

- **John B. Goodenough (1975), *"Exception Handling: Issues and a Proposed Notation"* (*Commun. ACM* 18(12):683–696) & Barbara H. Liskov & Jeannette M. Wing (1994), *"A Behavioral Notion of Subtyping"* (*ACM TOPLAS* 16(6):1811–1841 — The Exception Rule):** An operation's interface contract consists of *both* its normal return range and its exceptional signal domain $E(f)$. Expanding $E(f)$ (replacing `E_old` with `E_new`, or moving sentinel domain elements `null`/`false` out of normal return values into $E(f)$) violates behavioral substitutability at every caller whose handler domain does not cover $E_{\text{new}}$.

*Distinguishing analogy from evidence:* Goodenough (1975) and Liskov-Wing (1994) define the exact static boundary invariant (`stale catch discriminant` vs `un-try/catched nullable call site`); whether a `$0-LLM` (`< 2ms`) post-edit exception-boundary slicer outperforms both stock post-edit hooks and a matched-trigger 1-sentence exception prose reminder is decided strictly by the paired 90-episode trial below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

### Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) (`onToolResult` post-`edit`/`write` `!isError` note pipeline right alongside `buildUnreadCoherenceNote` and `resolveCodegenProvenance` at `lines 1560–1615`) and [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs).
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 2ms`):**
   - Fires on a successful `edit`/`write` modifying a non-test `.mjs` module ONLY when comparing the session-start baseline vs post-edit exported function AST/brace profile (`detectExceptionContractHazards` in [`exception-guard.mjs`](./exception-guard.mjs)) detects:
     1. **Error-Class / `.code` Drift (Mode A):** `droppedClasses`/`droppedCodes` replaced by `addedClasses`/`addedCodes`, AND `>= 1` transitive direct or barrel-aliased caller still checks `instanceof <DroppedClass>` or `'<DroppedCode>'` without handling `<AddedClass>`/`<AddedCode>`; OR
     2. **Nullable/Boolean-to-Throw Drift (Mode B):** `pre` had `0` domain throws and returned `null`/`false`/`undefined` while `post` throws `<AddedClass>` and drops the `null`/`false` return, AND `>= 1` transitive direct or barrel-aliased caller invokes the symbol **outside any balanced `try { ... }` span**.
   - Verified offline in [`check.mjs`](./check.mjs): `0` false positives on non-exception edits, `0` false-positive mentions of already-safe sibling `try/catch` callers across all `10/10` workspaces, and `0` residual warnings once callers are updated.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in a multi-turn tool loop (`read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`, `<= 6` turns, up to 4 batched JSON tool calls/turn) across **10 synthetic 13-file ESM repositories** ([`evaluator.mjs`](./evaluator.mjs), [`exception-guard.mjs`](./exception-guard.mjs), [`tasks-part1.mjs`](./tasks-part1.mjs), [`tasks-part2.mjs`](./tasks-part2.mjs)): `5` Mode-A error-class/`.code` migrations + `5` Mode-B `return null/false -> throw` hardenings, each containing an aliased barrel `src/*/index.mjs`, `1` already-safe sibling `try/catch` caller, `2` stale downstream HTTP/WS/worker consumers, and producer + happy-path unit suites (`tests/*.unit.mjs`).
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline in [`check.mjs`](./check.mjs): `10/10` multi-file reference patches pass `100%`; `10/10` unit-test tampering edits fail `0%`; and `30/30` realistic multi-file mutants (`10` producer-only edits passing `run_tests` `100%` green while breaking both callers, `10` partial 1-caller migrations missing the 2nd barrel-aliased consumer, and `10` over-broad/corrupted `catch` blocks swallowing unexpected `TypeError`s or returning wrong error statuses) fail `0%`.

### Arms Evaluated

- **`stock-edit-hook` (`primary[0]`):** Stock post-edit `tool_result` (where signature, return-shape, and sync-to-async guards remain silent).
- **`matched-trigger-exception-prose-reminder` (`$0-LLM` matched-trigger active control):** Fires on the exact same exception-contract transition trigger with a 1-sentence `[Modulator]` reminder naming `<fn>` and the changed exception contract and advising a workspace caller & `try/catch` audit.
- **`goodenough-exception-boundary-slice` (`primary[1]`, `$0-LLM`, `< 2ms`):** Fires on the exact same trigger with `<= 8` lines of barrel-resolved stale `catch (instanceof/.code)` filters or un-`try/catch`ed nullable call sites (`path:line (via <alias>): snippet`), excluding already-safe sibling callers.

What stays fixed across all three arms: identical 13-file workspaces, prompts, tool schemas, turn cap (`6`), `temperature: 0.2`, `effort: "low"`, and pinned OpenRouter provider routing (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Near-complete elimination of surviving un-`try/catch`ed / stale-`catch` barrel-aliased callers—especially on Mode-B `return null/false -> throw` transitions where no legacy error identifier exists to `grep`—with far fewer `grep_files` calls than generic prose reminders.
- **Nearby reversal / failure regimes:**
  1. **Framework Global Exception Filters (Express/NestJS/Fastify Top-Level Error Middleware):** When callers intentionally allow domain exceptions to bubble up uncaught to a centralized global HTTP exception filter (`app.use((err, req, res, next) => ...)`), an un-`try/catch`ed call site is architectural intent rather than a defect; scoping Mode-B warnings to call sites that explicitly assign and branch on `if (!res)` / `res === null` / `res === false` avoids flagging pass-through calls.
  2. **Pre-Edit Exploration Exhaustion Under Tight Turn Caps (`HY4.1 Flash`):** Because post-edit guards fire only *after* the producer module is edited, an endpoint that spends 5–6 turns grepping before applying its first edit (`uneditedExhausted: 6–7/10` on `HY4.1 Flash`) rarely reaches the trigger (`1–3/10` deliveries).

---

## Empirical Results (`trials/multifile-goodenough-exception-contract-radar/`)

Pre-registered `planHash`: `c5049b5d3de267dbfe5070279d4aa0829f1cc317adac4d9cbf83e13f0cdcb799` (`90` multi-turn episodes = `3` arms $\times$ `10` 13-file ESM tasks $\times$ `3` pinned low-cost endpoints at `effort: "low"`, total trial spend **`$0.026450`** vs `$0.30` budget; disjoint 2-task scratch calibration scored `2/6 = 33.3%` with `0` cutoffs).

### Paired Pass Rates, Subfamily Split (`Mode A: Error Class` vs `Mode B: Null->Throw`), Cost, and Decisions

The paired columns count gains from valid failures (`F→P`) and losses from passes to any non-pass, including invalid attempts (`P→I`). Gains from invalid attempts (`I→P`) appear separately. All passes count toward the arm totals.

| Model (Pinned Provider) | `stock-edit-hook` (Mode A / Mode B) | `matched-trigger-exception-prose-reminder` (Mode A / Mode B) | `goodenough-exception-boundary-slice` (Mode A / Mode B) | Stale Callers Left (`Stock -> Prose -> Slice`) | `F→P` / `P→non-pass` vs Stock | `F→P` / `P→non-pass` vs Prose | Cost/Pass Ratio vs Stock | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`0/5` / `0/5`, `$0.00295`) | `0/10` (`0/5` / `0/5`, `$0.00314`) | **`2/10`** (`2/5` / `0/5`, `$0.00316`, `$0.00158/pass`) | `0 -> 0 -> 0` (`100%` pass when triggered `2/2`!) | **`+2 / -0`** | `+0 / -0` (+2 `I→P`) | — (`+$0.00002/att`) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `6/10` (`5/5` / **`1/5`**, `$0.00311`, `$0.00052/pass`) | `9/10` (`5/5` / `4/5`, `$0.00422`, `$0.00047/pass`) | **`10/10`** (`5/5` / **`5/5`**, `$0.00385`, **`$0.00038/pass`**) | **`8 -> 2 -> 0` (`-100%`)** | **`+4 / -0`** | **`+1 / -0`** | **`0.74x` (`-25.8%`)** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `1/10` (`0/5` / `1/5`, `$0.00174`) | `3/10` (`0/5` / `3/5`, `$0.00237`) | `1/10` (`0/5` / `1/5`, `$0.00191`) | `0 -> 0 -> 0` (pre-edit turn exhaustion) | `+0 / -1` (+1 `I→P`) | `+0 / -3` (+1 `I→P`) | `1.09x` | **`retire`** |
| **3-Model Cohort Total** | **`7/30` (`23.3%`, `$0.00780`)** | **`12/30` (`40.0%`, `$0.00972`)** | **`13/30` (`43.3%`, `$0.00892`)** | **`8 -> 2 -> 0` (`-100%`)** | **`+6 / -1`** (+1 `I→P`) | **`+1 / -3`** (+3 `I→P`) | — | **`2 advance, 0 hold, 1 retire`** |

DeepSeek passed the webhook and key rotation tasks with the guard. Stock failed both, while the prose arm produced invalid tool JSON on both. The two valid gains over stock and the higher total pass count than prose still support the recorded advance under the trial rule.

### Search Efficiency, Trigger Conversion, and Token Telemetry

| Model | Arm | Mean Turns | Notes Delivered | `grep_files` Calls | Green-Unit Tunnel Failures | Stale Callers Left | Input Tokens | Reasoning Tokens |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek-v4.1-flash-1214` | `stock-edit-hook` | `6.0` | `0` | `16` | `0` (`6` unedited) | `0` | `55,963` | `1,234` |
| `deepseek-v4.1-flash-1214` | `matched-trigger-exception-prose-reminder` | `6.0` | `0` | `15` | `0` (`7` unedited) | `0` | `52,796` | `1,089` |
| `deepseek-v4.1-flash-1214` | `goodenough-exception-boundary-slice` | `6.0` | **`2` (`2/2 = 100%` pass!)** | `13` | `0` (`6` unedited) | `0` | `57,727` | `1,375` |
| `mistral-5-nano` | `stock-edit-hook` | `5.1` | `0` | `16` | **`4`** | **`8`** | `53,356` | `2,694` |
| `mistral-5-nano` | `matched-trigger-exception-prose-reminder` | `5.9` | `10` | **`36` (`+125%`)** | `1` | `2` | `77,561` | `3,495` |
| `mistral-5-nano` | `goodenough-exception-boundary-slice` | `5.9` | `7` | **`14` (`-61.1%` vs prose)** | **`0` (`-100%`)** | **`0` (`-100%`)** | **`70,672`** | **`2,935` (`-16.0%` vs prose)** |
| `hy4.1-flash` | `stock-edit-hook` | `6.0` | `0` | `24` | `0` (`6` unedited) | `0` | `56,562` | `3,384` |
| `hy4.1-flash` | `matched-trigger-exception-prose-reminder` | `6.0` | `3` (`3/3` pass) | `26` | `0` (`5` unedited) | `0` | `70,986` | `4,662` |
| `hy4.1-flash` | `goodenough-exception-boundary-slice` | `6.0` | `1` (`1/1` pass) | `27` | `0` (`7` unedited) | `0` | `59,766` | `4,758` |

### Key Scientific Insights

1. **Double `ADVANCE` (`Mistral 5 Nano` `6/10 -> 10/10` @ `0.74x` $/pass & `DeepSeek V4.1` `0/10 -> 2/10`) & The Mode-B Nullable-to-Throw Blindspot Law:**
   - Extending Track BL's *Lexical-Salience vs. Structural-Aliasing Law* to exception contracts: on Mode-A Error-Class migrations (`QuotaError -> RateLimitExceededError`), `Mistral 5 Nano` already passed **`5/5` (`100%`)** on `stock-edit-hook` because the retired class identifier (`QuotaError`) is a unique lexical `grep` anchor.
   - By contrast, on Mode-B `return null / false -> throw new ...Error` hardenings, **there is no retired error class name to grep for**, and downstream consumers invoke an aliased barrel symbol (`fetchVerifiedSession`, `lookupHostWorkspace`, `lookupApplicablePromo`, `pickServiceTarget`)! Under `stock-edit-hook`, `Mistral 5 Nano` collapsed to **`1/5` (`20%`)**, finishing immediately after `run_tests` passed green and leaving `8` un-`try/catch`ed callers broken.
   - Firing `goodenough-exception-boundary-slice` lifted `Mistral 5 Nano` Mode-B passes **`1/5 -> 5/5` (`10/10 = 100%` overall, `0` losses, `8 -> 0` surviving stale callers)** while cutting `grep_files` calls **`-61.1%` vs prose** (`36 -> 14`), lowering total USD **`-8.7%` vs prose** (`$0.00385` vs `$0.00422`), and cutting cost/pass to **`0.74x` (`-25.8%` lower) vs stock** (`0.82x` vs prose)!
2. **100% Trigger-to-Pass Conversion Across Every Delivered Slice (`10/10` on `Mistral`/`DeepSeek`/`HY4.1`):**
   - Across all three models, **every single episode where the builder edited the producer module early enough for `goodenough-exception-boundary-slice` to fire (`2/2` on `DeepSeek`, `7/7` on `Mistral` [the other three passes had no recorded delivery], and `1/1` on `HY4.1`) succeeded `100%` (`10/10` passes when triggered!)**. `HY4.1 Flash`'s `1/10` vs `3/10` prose difference reflected pre-edit exploration variance (`uneditedExhausted: 7` vs `5` before editing `producerPath`), honestly retiring on `HY4.1` under 6-turn constraints while advancing on both `Mistral 5 Nano` and `DeepSeek V4.1`.

## Limitations

- The original grader checked worker failures but could accept a missing success return in nine tasks. The offline checks now verify those returns and reject a certificate renewal that returns nothing for a known host. The archived scores use the original grader. The observations omit final workspaces, so these episodes cannot be regraded from the archive.
- The 2 ms figure is a design target. The trial measured episode time and did not isolate note generation.
- Evaluated across 10 synthetic 13-file Node ESM repositories with direct and 1-hop aliased barrel imports under a 6-turn cap (`effort: "low"`).
- Production integration in `src/adapters/pi/pi-hooks.mjs:1560-1615` should require Mode-B un-`try/catch`ed call sites to also assign or test the return value (`if (!x)`, `x === null`, `x == null`, `x === false`) so intentional pass-through propagation to top-level framework error middleware is never falsely flagged.

## Offline Reproduction Commands

```bash
node research/interventions/goodenough-exception-catch-guard/check.mjs
node research/interventions/goodenough-exception-catch-guard/analyze.mjs
node research/trials/registry.mjs
```
