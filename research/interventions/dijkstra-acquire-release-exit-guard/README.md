# Dijkstra Acquire-Release Early-Exit Guard

This study evaluated the acquire-release guard before [the production implementation in #685](https://github.com/PathGuided/modulator/pull/685). The baseline represents the earlier post-edit behavior.

## 1. What failure did you observe, and where is the evidence?

Across multi-file Node.js/TypeScript backend repositories, infrastructure collaborators (`src/infra/lease-lock.mjs`, `src/infra/tx-session.mjs`, `src/infra/conn-pool.mjs`, `src/infra/concurrency-gate.mjs`, `src/infra/inflight-tracker.mjs`) expose paired **acquire / release** lifecycles (`acquireLease` / `releaseLease`, `beginTx` / `commitTx` + `rollbackTx`, `checkoutClient` / `releaseClient`, `enterSlot` / `leaveSlot`, `markInflight` / `clearInflight`).

When a feature ticket asks a builder to wire an early-return short-circuit (idempotency replay, dry-run preview, cache hit, empty dataset) plus a fallible policy collaborator (`src/domain/*-policy.mjs`) or async hook (`await ctx.*`) into a realistic 110–155-line service handler where `acquire*` sits near the top of the function and `release*`/`commit*` sits 25–45 lines lower (often below the initial 120-line `read_file` window) outside `try { ... } finally { ... }`:

1. **Single-Call Unit Suites Pass `100%` Green:** Both happy-path tests and single-call early-return / `assert.rejects(...)` assertions in `test/unit.test.mjs` run on fresh test contexts and pass without making a subsequent call against the same lock key, transaction session, pool slot, or inflight tracker.
2. **Immediate Cross-Call Deadlock / Capacity Exhaustion:** On the very next operation for that resource, the untouched collaborator throws `LEASE_ALREADY_HELD`, `TX_ALREADY_ACTIVE`, `POOL_EXHAUSTED`, `CONCURRENCY_CAP_REACHED`, or `INFLIGHT_OPERATION_ACTIVE` because the early `return`, `throw`, or rejected `await` bypassed `release*` / `rollback*`.
3. **Earlier Modulator Post-Edit Guards:** Before #685, `buildUnreadCoherenceNote` (arity/return-key/async coherence), `buildExceptionContractNote` (swallowed catch blocks), `buildJsonWireBoundaryNote`, and `resolveCodegenProvenance` did not report this pattern because function signatures, return shapes, `async` modifiers, and propagated error types match the ticket.

In our 90-episode prospective trial (`trials/multifile-acquire-release-early-exit-guard/`, 10 synthetic 14-file Node.js ESM workspaces spanning 5 resource lifecycle families), unguided `stock-edit-hook` passed only **`11/30` (`36.7%`)** with **`19/30` (`63.3%`)** lifecycle-oracle failures, including **`0/10` passes** on `Mistral 5 Nano` (`meanReadCalls = 2.80`, stopping at line 120 above the unguarded cleanup) and **`2/10` (`8/10` leaks)** on `DeepSeek V4.1`.

## 2. Which concept might explain the failure?

- **Path-Symmetric Resource Conservation — Edsger W. Dijkstra (1968), *"Cooperating Sequential Processes,"* in F. Genuys (ed.), *Programming Languages* (Academic Press, pp. 43–112), and Bjarne Stroustrup (1994), *The Design and Evolution of C++* (§16.5, *Resource Acquisition Is Initialization [RAII]*):** Dijkstra established that every control-flow path leaving a critical section after semaphore acquisition $P(S)$ must execute its paired $V(S)$ restoration, so net occupancy $\Delta S = 0$ holds across normal exits, conditional short-circuits, and exceptional aborts alike. Unlike C++/Rust lexical destructors, JavaScript/TypeScript lacks implicit scope-exit destructors unless post-acquisition control flow is structurally enclosed in `try { ... } finally { release(...) }` (or `catch`/`finally` rollback compensation for transactions).
- **Distinguishing analogy from evidence:** Path-symmetry explains why localized edits near `acquire*` silently violate below-the-fold `release*` invariants while passing single-call tests. Whether a `$0-LLM` (`< 2ms`) post-`edit`/`write` control-flow symmetry slice naming the exact below-the-fold cleanup line and collaborator lock invariant outperforms matched-trigger `try/finally` prose in multi-turn loops is tested directly here.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Exact Modulator Integration Point:** Plugs into `onToolResult` post-`edit`/`write` in [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) (`lines 1632–1674`, directly alongside `buildExceptionContractNote` and `buildJsonWireBoundaryNote`), bounded at `<= 4` deliveries/session and deduplicated by `(editedPath, fnName, acquireSym)`.
- **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 2ms`):** Fires on successful `edit` or `write` of non-test JS/TS source files when intra-procedural control-flow analysis on `nextText` finds a function calling **both** an acquire primitive (`acquire*`, `lock*`, `beginTx*`, `startTransaction*`, `checkout*`, `borrow*`, `enterSlot*`, `reserveSlot*`, `markInflight*`, `allocateStaging*`) and its paired release/rollback primitive (`release*`, `unlock*`, `commit*`/`rollback*`, `checkin*`, `leaveSlot*`, `freeSlot*`, `clearInflight*`, `cleanupStaging*`), where an early `return`, `throw`, unguarded `await`, or 1-hop imported throwing helper executes after acquisition while cleanup lies outside an enclosing `finally`/`catch` block. Requiring *both* acquire and release inside the same function avoids false positives on handle-returning factory helpers.
- **Three Arms Tested (prompts, tools, `effort: low`, `temperature: 0`, `maxTokens: 24000`, and `<= 8` multi-turn JSON tool steps held strictly fixed):**
  1. `stock-edit-hook` (`primary[0]`): Standard post-`edit`/`write` acknowledgment with zero acquire/release signal.
  2. `matched-trigger-finally-cleanup-prose` (matched-trigger active control): Fires on the exact same `$0-LLM` control-flow bypass trigger and deduplication key, delivering a 2-sentence generic reminder (*"Ensure any acquired locks, leases, database transactions, concurrency slots, or pooled connections are always released or rolled back across all early-return and exception paths. Use try/finally or catch compensation so subsequent operations on the same resource do not deadlock or exhaust capacity."*) with no `file:line` slice.
  3. `dijkstra-acquire-release-bypass-slice` (`primary[1]`): Emits a 5-line `[modulator: acquire-release-exit-leak]` slice naming: (a) acquisition line, (b) bypassing early-exit / throwing-collaborator / `await` line, (c) below-the-fold unguarded release/commit line, and (d) the untouched `src/infra/*.mjs` collaborator's state-lock invariant (`LEASE_ALREADY_HELD`, `TX_ALREADY_ACTIVE`, `POOL_EXHAUSTED`, etc.).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `dijkstra-acquire-release-bypass-slice` will eliminate cross-call resource leaks (`acquireReleaseLeakFails -> 0`) and outperform `matched-trigger-finally-cleanup-prose` on turn efficiency and pass rate because naming the exact below-the-fold `release*`/`commit*` line spares the builder extra `read_file` pagination turns under an 8-turn budget.
- **Harm / Reversal Regimes:**
  1. **Asynchronous Ownership Transfer / Background Continuation:** If a function intentionally transfers an acquired handle into a background callback that releases it asynchronously while only an error branch releases locally, requiring `finally` would release prematurely; production deployment should suppress when the handle identifier is passed into a closure or returned directly on the normal path.
  2. **High-Exploration Thinking Routes Near Ceiling (`HY4.1 Flash`):** Endpoints that already read full multi-window files (`meanReadCalls = 7.30`, `9/10` baseline) have minimal leak headroom (`1/10` leak).

## 5. Prospective Multi-File Trial Results (`trials/multifile-acquire-release-early-exit-guard/`)

- **Pre-Registration & 4-Mutant Grader Verification:** `planHash = 7f2d9c3426575e2fcdfcd2f31c7a495f204c998be9a4d80bcac31f0e8bbd9600` (`10` 14-file Node.js ESM service workspaces across 5 lifecycle families: `lease_lock`, `db_transaction`, `connection_pool`, `concurrency_semaphore`, `inflight_dedup`; `40/40` mutants rejected at `0%`, `20/20` Mutant-1 & Mutant-2 leaks caught by `detectDijkstraAcquireReleaseBypass`, `0/10` false triggers on clean reference builds; disjoint 2-task scratch calibration landed at `2/6 = 33.3%` with `0` cutoffs before freezing `plan.json`).
- **Total Spend:** `$0.098215` across 90 multi-turn episodes (`budgetUsd: 0.24`).

### Pooled Summary (`30` episodes / arm)

| Arm | Total Passes | `DeepSeek + Mistral` Passes | Lease (`6`) | DB Tx (`6`) | Conn Pool (`6`) | Semaphore (`6`) | Inflight/Stage (`6`) | Lifecycle Oracle Failures | Total USD |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `stock-edit-hook` (`primary[0]`) | `11/30` (`36.7%`) | `2/20` (`10.0%`) | `2/6` | `2/6` | `2/6` | `2/6` | `3/6` | `19/30` | `$0.025216` |
| `matched-trigger-finally-cleanup-prose` | `25/30` (`83.3%`) | `17/20` (`85.0%`) | `5/6` | `6/6` | `6/6` | `4/6` | `4/6` | `1/30` | `$0.037436` |
| `dijkstra-acquire-release-bypass-slice` (`primary[1]`) | **`28/30` (`93.3%`)** | **`19/20` (`95.0%`)** | **`6/6`** | **`6/6`** | **`6/6`** | **`5/6`** | **`5/6`** | **`0/30` (`-100%`)** | **`$0.035563`** |

The oracle checks functional outputs and subsequent operations on the same resource. The treatment recorded zero oracle failures and two incomplete grades, one turn exhaustion and one cutoff.

### Per-Model Paired Outcomes (`2 ADVANCE, 1 HOLD, 0 RETIRE`)

| Model (`provider pin`, `effort: low`) | `stock-edit-hook` | `matched-trigger-finally-cleanup-prose` | `dijkstra-acquire-release-bypass-slice` | Valid `F->P` / Losses vs Stock | vs Prose | Cost / Pass (Stock $\to$ Prose $\to$ Dijkstra) | Mean Time | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `2/10` (oracle failures:`8`) | `8/10` (oracle failures:`0`, turnExh:`2`) | **`9/10`** (oracle failures:**`0`**, turnExh:`1`) | **`+7` / `0`** (`+7` net) | **`+1` / `0`** | `$0.003009` $\to$ `$0.000978` $\to$ **`$0.000734` (`-75.6%`)** | `19.0s` $\to$ `19.2s` (`+0.2s`, **`-3.0s` vs prose**) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `0/10` (oracle failures:`10`) | `9/10` (oracle failures:`1`) | **`10/10`** (oracle failures:**`0`**) | **`+10` / `0`** (`+10` net!) | **`+1` / `0`** | `null` (`0/10`) $\to$ `$0.000753` $\to$ **`$0.000674` (`-10.4%` vs prose)** | `7.5s` $\to$ `11.1s` (`+3.6s`) | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `9/10` (oracle failures:`1`, `0C`) | `8/10` (oracle failures:`0`, `2C`) | **`9/10`** (oracle failures:**`0`**, `1C` at `d=0`) | `+1` / `-1` (`P->C` at `d=0`) | **`+1` / `0`** | `$0.001636` $\to$ `$0.002855` $\to$ `$0.002468` | `58.5s` $\to$ `75.8s` (`-1.8s` vs prose) | **`hold`** |

### Key Mechanism Findings

1. **Observed Lifecycle-Oracle Failures Fell From 19 to 0.** The treatment passed 28 of 30 episodes, including all ten on Mistral 5 Nano. The two incomplete treatment episodes did not yield a lifecycle-oracle grade.
2. **Strict Dominance Over Matched-Trigger `try/finally` Prose on `DeepSeek V4.1` and `Mistral 5 Nano` (Higher Accuracy AT Lower Total Spend):** Because `matched-trigger-finally-cleanup-prose` gave no line coordinates for the below-the-fold `release*`/`commit*` site or collaborator `rollback*` export, `DeepSeek V4.1` burned extra `read_file` calls (`5.20 -> 6.30`) and hit `turn_exhausted` twice (`8/10`, `$0.007823`, `22.2s`), while `Mistral 5 Nano` still failed the lifecycle oracle in one episode (`9/10`, `$0.006774`). Naming the exact below-the-fold cleanup line and collaborator lock invariant beat `prose` on **every single model** (`9 vs 8` DeepSeek, `10 vs 9` Mistral, `9 vs 8` HY4.1) while spending **less total USD than `prose` across all three models** (`$0.035563` vs `$0.037436`).

## 6. Offline Verification

```bash
node research/interventions/dijkstra-acquire-release-exit-guard/check.mjs
node research/interventions/dijkstra-acquire-release-exit-guard/analyze.mjs
node research/trials/registry.mjs
```

To replay model-written workspaces, pass a synchronous `runIsolated(filesMap, command)` executor to `stepCa2JsonActions` and as the second argument to `gradeRepository`. It must return `{ exitCode, output }` and run in a disposable OS sandbox with filesystem access limited to the synthetic workspace and runtime, bounded processes and time, and networking disabled. Keep provider credentials and host files outside that sandbox. The offline commands above execute only checked-in fixtures and replay saved scores.
