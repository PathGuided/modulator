# Helland Retry Side-Effect Idempotency Guard

## 1. What failure did you observe, and where is the evidence?

When a feature ticket asks an agent to add bounded retry resilience (`for (let attempt = 1; attempt <= maxAttempts; attempt++)`, `while (...)`, or `withRetry(async () => { ... })`) around a flaky external transport, payment rail, carrier API, or hypervisor RPC inside an orchestrator (`src/workflows/*.mjs`), builders routinely wrap the entire pre-existing sequence of workflow steps—or a neutral-sounding 1-hop barrel-imported staging helper (`stageParcelManifest`, `prepareAesFilingPacket`, `assembleEftpsDraft`)—inside the `try` loop, or hoist a pre-allocation step above the loop without invoking its compensating rollback on terminal retry exhaustion.

Inside those 1–2-hop barrel-imported collaborators (`src/domain/index.mjs` $\to$ `src/ledger/*`, `src/inventory/*`, `src/quota/*`, `src/sequence/*`, `src/outbox/*`) sit non-idempotent state mutations (`balances.set(id, cur - cents)`, `available -= qty`, `usedTokens += tokens`, `counter.current += 1`, `outbox.entries.push(...)`):

1. **Silent $K\times$ Amplification Behind Passing Unit Tests:** Workflow unit tests (`test/unit.test.mjs`) assert retry count and return envelopes (`{ ok: true, ..., attempts: 3 }` after `2` transient `retryable: true` errors, plus immediate rethrow on `retryable: false`). Naive retry wrapping passes `test/unit.test.mjs` `100%` green (`Exit code 0`) while **multiplying ledger debits, stock reservations, rate quotas, monotonic serials, and outbox messages $3\times$**—or permanently leaking debited balances when all `maxAttempts` attempts fail.
2. **Complete Invisibility to Existing Post-Edit Guards:** None of `@pathguided/modulator`'s existing post-edit hooks (`#507` export arity, `#541` return keys, `#550` `sync -> async`, `#586` `@generated` provenance, `#614` `throw/catch` exception contracts in `src/adapters/pi/pi-hooks.mjs:1596–1675`) triggers because the collaborators' signatures, return shapes, and thrown error classes were not modified.

In our 90-episode prospective trial across 10 13-file Node.js ESM repositories (`trials/multifile-retry-sideeffect-amplification-guard/`), `stock-edit-hook` scored only **`4/30` (`13.3%`)** (`0/10` on `deepseek/deepseek-v4.1-flash-1214`, `0/10` on `mistralai/mistral-5-nano`, `4/10` on `tencent/hy4.1-flash`), and **`100%` (`26/26`) of baseline failures** passed `test/unit.test.mjs` (`gradeStage: "integration"`) while silently corrupting collaborator conservation invariants.

## 2. Which concept might explain the failure?

- **Pat Helland (2012), ["Idempotence Is Not a Medical Condition"](https://doi.org/10.1145/2160718.2160734), *Communications of the ACM* 55(5):56–65** — At-least-once retry loops convert single-invocation sequential code into distributed redelivery channels; any state mutation executed inside the redelivery envelope without an explicit idempotency key (`idempotencyKey` deduplication) or outside-the-loop separation violates state conservation proportional to the transient failure count $K$.
- **Hector Garcia-Molina & Kenneth Salem (1987), ["Sagas"](https://doi.org/10.1145/38714.38742), *ACM SIGMOD Record* 16(3):249–259** — Hoisting a resource reservation or ledger debit *ahead* of a fallible multi-attempt remote step avoids $K\times$ amplification on eventual success, but leaks committed state on terminal failure unless paired with an explicit **compensating action** (`release*`, `rollback*`, `refund*`, `restore*`, `abort*`, `cancel*`) in the terminal failure path.
- *Analogy vs. evidence:* Helland's idempotency calculus and Saga compensation explain the dual failure modes (**Mode A** in-loop $K\times$ amplification and **Mode B** pre-loop uncompensated terminal-failure leak); whether a `< 2ms` `$0-LLM` 1–2-hop collaborator mutation & compensator slicer beats both stock post-edit acknowledgments and a matched-trigger prose idempotency reminder (`matched-trigger-retry-idempotency-prose`) is tested across 90 paired multi-turn episodes below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`retry-guard.mjs` targeting `onToolResult` post-`edit`/`write` in `src/adapters/pi/pi-hooks.mjs:1596–1675`):**
  On every successful non-test JS/TS `edit_file` or `write_file` (`<= 4` deliveries/session, deduplicated separately across `inloop` and `preloop` modes by `retry-sideeffect:${relPath}:${mode}:${origName}`):
  1. `stock-edit-hook` (`primary[0]`): Standard `Edited <path>.` acknowledgment.
  2. `matched-trigger-retry-idempotency-prose` (`$0-LLM` matched-trigger active control): Fires on the **exact same `analyzeRetrySideEffectAmplification` trigger** and mode-aware deduplication key, appending a 2-sentence `[modulator: retry-idempotency-reminder]` warning to verify that state mutations inside the retry scope are idempotent or hoisted and cleanly rolled back when retries exhaust (no file/line collaborator slice).
  3. `helland-retry-collaborator-mutation-slice` (`primary[1]`): `$0-LLM` (`< 2ms` in Node.js) `analyzeRetrySideEffectAmplification(filesOrCwd, relPath, prevContent, nextContent)`:
     - Extracts newly added or modified retry scopes (`for` / `while` attempt loops containing `try/catch`, or `withRetry` / `retry` callbacks),
     - Chases 1–2-hop relative and barrel-re-exported (`export { ... } from`, `export * from`) collaborator definitions—and 2nd-hop staging callees—on disk,
     - Flags **Mode A (In-Loop Amplification)** when a collaborator called inside the retry loop executes state mutations (`+=`, `-=`, `++`, `.push`, `.set`, `.add`) without a recognized duplicate check, and **Mode B (Pre-Loop Uncompensated Leak)** when a mutating collaborator with a sibling compensator (`release*` / `rollback*` / `refund*` / `restore*` / `abort*` / `cancel*`) is hoisted before the retry loop without invoking any compensator on terminal failure,
     - Appends a 4–6-line `[modulator: retry-sideeffect-amplification]` slice showing the exact defining `file:line` mutation snippet, unused `idempotencyKey` support, and sibling compensator signature(s).
- **Replay caveat.** The guard was tightened after the trial. The current check recognizes the fixtures’ early return on a previously seen key followed by recording the same key in the same Set before the business mutation. Logging a key alone leaves the warning active. The rollback check ignores comments and quoted examples. This heuristic can still flag other valid deduplication patterns. The recorded outcomes describe the original runs.
- **What stays fixed:** Identical 13-file Node.js ESM repositories (`5` `hop=1` barrel-aliased dual-collaborator tasks + `5` `hop=2` staging-helper tasks), identical `BUILDER_SYSTEM` and `<task>` prompts, identical `maxTurns = 7` multi-turn JSON action loop (`list_files`, `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`), `reasoning.effort = "low"`, `temperature = 0.2`, `maxTokens = 32768`, and pinned OpenRouter endpoints (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `helland-retry-collaborator-mutation-slice` substantially reduces silent side-effect amplification and terminal-failure state leaks over `stock-edit-hook`, and strongly outperforms `matched-trigger-retry-idempotency-prose` on fast non-exhaustive models (`DeepSeek V4.1`, `Mistral 5 Nano`) that do not spontaneously chase 1–2-hop barrel re-exports to discover hidden mutations and sibling compensators.
- **Nearby harm / reversal regime:**
  1. **Mode A $\to$ Mode B Key Collision (Caught & Fixed in Scratch Calibration):** In `calib-bx2-v2`, using a single deduplication key `(relPath, origName)` caused an agent's first edit (Mode A: `in-loop`) to suppress the second warning when the agent's repair edit hoisted the call above the loop without adding `catch` compensation (Mode B: `pre-loop`). Separating keys into `inloop:${origName}` and `preloop:${origName}` lifted `DeepSeek V4.1` from `0/2` to `2/2` in scratch calibration (`8/10` prospective).
  2. **Intentional Per-Attempt Telemetry Counters:** Calling an intentional per-attempt telemetry counter (`metrics.recordRetryAttempt()`) inside a retry loop would trigger a 1-time advisory note; scoping or skipping functions named `*Attempt*` / `*Metric*` / `*LogAttempt*` avoids false alarms on intentional per-try counters.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/adapters/pi/pi-hooks.mjs`: Inside `onToolResult` post-`edit`/`write` (lines `1596–1675`, alongside `buildUnreadCoherenceNote` and `buildExceptionContractNote`), invoke `buildRetrySideEffectNote(sessionCwd, pathVal, tracked.prevEditContent, nextText)` with `retryGuardDeliveries < 4` and `retryGuardKeysSeen` deduplication.
2. **100% Repo-Agnostic Observable Trigger:**
   - Fires strictly on successful non-test JS/TS `edit` / `write` `tool_result` events that introduce or modify a retry scope invoking (or preceded by an uncompensated call to) a 1–2-hop workspace collaborator containing state-mutating statements.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across `10` disjoint 13-file Node.js ESM repositories spanning ledger debits, bin/seat inventory reservations, token/GPU/port rate quotas, monotonic BOL/filing/ACH trace sequences, and compliance/webhook outboxes across 1-hop and 2-hop barrel-re-exported collaborators (`src/domain/index.mjs`).
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` verifies offline that all `10` initial checkouts fail (`0%`), all `10` `naiveRetryPatches` pass `test/unit.test.mjs` while failing conservation invariants (`unitOk: true, ok: false`), `10/10` primary `referencePatches` pass (`100%`), `10/10` independent open-DOF `altValidPatches` pass (`100%`), test tampering fails (`0%`), and **`30/30` distinct buggy multi-file `mutantPatches`** (`3` per task: in-loop amplification, hoisted without terminal rollback, and partial 1-of-2 collaborator fix) fail (`0%`).

---

## Trial Results: `trials/multifile-retry-sideeffect-amplification-guard/`

The scorecards record the original prototype. Later guard fixes were verified with offline fixtures.

- **Pre-Registration & Disjoint Calibration:** Disjoint 2-task scratch calibration (`calib-bx2-library-interloan-hold`, `calib-bx2-ev-charger-preauth-session`; enforced disjoint by `FORBIDDEN_CALIB_RE` in `check.mjs`) confirmed non-ceiling baseline and `5/6` (`83.3%`, `0` cutoffs) treatment accuracy at `maxTurns = 7`. Prospective `plan.json` was frozen prior to all 90 trial cells (`planHash = a96612b11117a0caa89248d96f2e1420f7acf242c5b4ac5195d5aace94e8a144`).
- **Total Prospective Spend:** **`$0.06818`** across 90 multi-turn episodes (`budgetUsd = $0.25`, `0` cutoffs, `0` invalid cells).

### Paired Per-Model Scorecard (`N = 10` 13-File Repositories per Model $\times$ `3` Arms = `90` Episodes)

| Pinned Model (`provider`) | Arm | Pass Rate | `hop=1` / `hop=2` | Net vs Stock | Silent Leak Failures | Total USD | Cost / Pass | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `stock-edit-hook` | `0/10` (`0.0%`) | `0/5` / `0/5` | — | `10/10` | `$0.002536` | `n/a` | `6.90s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `matched-trigger-retry-idempotency-prose` | `3/10` (`30.0%`) | `0/5` / `3/5` | `+3 / -0` | `7/10` | `$0.005100` | `$0.00170` | `14.63s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **`helland-retry-collaborator-mutation-slice`** | **`8/10` (`80.0%`)** | **`3/5` / `5/5`** | **`+8 / -0`** | **`2/10`** | **`$0.006616`** | **`$0.00083` (`0.49x` ctrl)** | **`15.61s`** | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `stock-edit-hook` | `0/10` (`0.0%`) | `0/5` / `0/5` | — | `10/10` | `$0.002573` | `n/a` | `4.70s` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `matched-trigger-retry-idempotency-prose` | `1/10` (`10.0%`) | `0/5` / `1/5` | `+1 / -0` | `9/10` | `$0.003563` | `$0.00356` | `6.92s` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`helland-retry-collaborator-mutation-slice`** | **`8/10` (`80.0%`)** | **`3/5` / `5/5`** | **`+8 / -0`** | **`2/10`** | **`$0.006155`** | **`$0.00077` (`0.22x` ctrl)** | **`10.58s`** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `stock-edit-hook` | `4/10` (`40.0%`) | `0/5` / `4/5` | — | `6/10` | `$0.010583` | `$0.00265` | `46.79s` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `matched-trigger-retry-idempotency-prose` | `10/10` (`100.0%`) | `5/5` / `5/5` | `+6 / -0` | `0/10` | `$0.015645` | `$0.00156` | `67.34s` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **`helland-retry-collaborator-mutation-slice`** | **`9/10` (`90.0%`)** | **`5/5` / `4/5`** | **`+6 / -1`** | **`1/10`** | **`$0.015408`** | **`$0.00171` (`0.65x` stock)** | **`62.35s` (`-7.4%` ctrl)** | **`hold`** |
| **Pooled Cohort (`30` pairs / arm)** | `stock-edit-hook` | `4/30` (`13.3%`) | `0/15` / `4/15` | — | `26/30` | `$0.015692` | `$0.00392` | `19.46s` | — |
| **Pooled Cohort (`30` pairs / arm)** | `matched-trigger-retry-idempotency-prose` | `14/30` (`46.7%`) | `5/15` / `9/15` | `+10 / -0` | `16/30` | `$0.024308` | `$0.00174` | `29.63s` | — |
| **Pooled Cohort (`30` pairs / arm)** | **`helland-retry-collaborator-mutation-slice`** | **`25/30` (`83.3%`)** | **`11/15` / `14/15`** | **`+22 / -1`** | **`5/30`** | **`$0.028179`** | **`$0.00113` (`-71.3%` stock / `-35.1%` ctrl)** | **`29.51s`** | **`2 advance, 1 hold`** |

### Per-Task Paired Marks (`stock / matched-prose / collaborator-slice`)

| 13-File Retry Conservation Task | Hop Depth | `deepseek-v4.1-flash-1214` | `mistral-5-nano` | `hy4.1-flash` |
| :--- | :---: | :---: | :---: | :---: |
| `wire-payout-ach-rail-retry` | `hop=1` | `F / F / F` | `F / F / P` | `F / P / P` |
| `warehouse-carrier-label-retry` | `hop=2` | `F / F / P` | `F / F / P` | `P / P / P` |
| `llm-inference-token-quota-retry` | `hop=1` | `F / F / P` | `F / F / F` | `F / P / P` |
| `customs-export-declaration-retry` | `hop=2` | `F / P / P` | `F / F / P` | `P / P / P` |
| `pharmacy-eprescribe-ncpdp-retry` | `hop=1` | `F / F / F` | `F / F / F` | `F / P / P` |
| `airline-gds-seat-ticketing-retry` | `hop=2` | `F / P / P` | `F / F / P` | `P / P / F` |
| `cloud-gpu-spot-provision-retry` | `hop=1` | `F / F / P` | `F / F / P` | `F / P / P` |
| `payroll-tax-eftps-remittance-retry` | `hop=2` | `F / P / P` | `F / F / P` | `P / P / P` |
| `marketplace-escrow-capture-retry` | `hop=1` | `F / F / P` | `F / F / P` | `F / P / P` |
| `telecom-number-port-npac-retry` | `hop=2` | `F / F / P` | `F / P / P` | `F / P / P` |

### Key Scientific & Architectural Findings

1. **`4/30 (13.3%) -> 14/30 (46.7%) Prose -> 25/30 (83.3%) Collaborator Slice` with `2` `ADVANCE`s and `-71.3%` Lower Pooled Cost/Pass:**
   - Under `stock-edit-hook`, **`26/30` (`86.7%`)** of multi-turn builds passed `test/unit.test.mjs` and called `finish` with silent $3\times$ amplification or leaked terminal state (`0/10` on both `DeepSeek V4.1` and `Mistral 5 Nano`).
   - `helland-retry-collaborator-mutation-slice` lifted `deepseek/deepseek-v4.1-flash-1214` from **`0/10 -> 8/10`** (`+8 / -0`, **`5/5 = 100%` on `hop=2` staging helpers**, `-51.2%` lower cost/pass than `matched-trigger-retry-idempotency-prose` `$0.00170 -> $0.00083`) and lifted `mistralai/mistral-5-nano` from **`0/10 -> 1/10 prose -> 8/10`** (`+8 / -0`, **`8.0x` over matched-trigger prose**, **`5/5 = 100%` on `hop=2`**, `-78.4%` lower cost/pass than prose `$0.00356 -> $0.00077`).
2. **Capability-Tier Split Between Trigger Salience (`HY4.1 Flash`) and Cross-File Compensator Slicing (`DeepSeek V4.1` & `Mistral 5 Nano`):**
   - On `tencent/hy4.1-flash` (`46.8s–67.3s` mean episode latency), the `$0-LLM` post-edit retry-scope trigger itself drove accuracy from `4/10` (`stock`) to `10/10` (`matched-trigger-retry-idempotency-prose`) and `9/10` (`helland-retry-collaborator-mutation-slice`, `-7.4%` faster and slightly cheaper than prose); because `9/10 < 10/10` against the pre-registered active-control non-inferiority gate, `HY4.1 Flash` is honestly recorded as **`hold`**.
   - Conversely, on fast low-cost workhorses (`DeepSeek V4.1` and `Mistral 5 Nano`), **generic prose completely failed on `hop=1` dual-collaborator tasks (`0/10` combined across both models!)** because builders hoisted one call without knowing the barrel-exported sibling compensator (`refundSettlementAccount`, `releaseTenantGpuQuota`, `restoreEscrowHoldCents`), whereas `helland-retry-collaborator-mutation-slice` lifted combined `DeepSeek + Mistral` accuracy from **`4/20` (`20.0%`) under prose to `16/20` (`80.0%`)**.

## Limitations & Next Steps

- **External SDK & ORM Side Effects (`prisma.*`, `stripe.*`, `redis.*`):** `collectImportedCallTargets` currently resolves relative workspace JS/TS modules (`./...`, `../...`); pairing workspace slicing with a lightweight side-effect verb heuristic (`.create(`, `.increment(`, `.rpush(`) on external SDK imports extends protection to third-party persistence clients.
- **Third-Party Retry Wrappers (`p-retry`, `async-retry`):** `extractRetryScopes` currently matches `for`/`while` + `try/catch` and `withRetry`/`retry`/`retryAsync`/`executeWithRetry`/`runWithRetry`; adding `pRetry(` increases recall on npm retry helpers.

## Offline Reproduction & Verification

```bash
node research/interventions/helland-retry-sideeffect-idempotency-guard/check.mjs
node research/interventions/helland-retry-sideeffect-idempotency-guard/analyze.mjs
node research/trials/registry.mjs
```
