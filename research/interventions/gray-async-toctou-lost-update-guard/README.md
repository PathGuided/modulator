# Gray Async TOCTOU & Lost-Update Atomic-Primitive Guard

## 1. What failure did you observe, and where is the evidence?

In multi-file Node.js ESM backend services (`src/services/*.mjs` coordinating `src/repos/*.mjs`, `src/gateways/*.mjs`, and `src/infra/key-mutex.mjs`), every `await` expression suspends the executing coroutine and yields the event loop to concurrent in-flight requests (`Promise.all([reqA, reqB])`). When a ticket asks a coding agent to extend an existing CRUD service (wallet payouts, single-use promo vouchers, flash-sale inventory holds, per-tenant token budgets, versioned legal contract clauses, OAuth refresh-token rotation, seat-block holds, gift-card split-tender checkouts, CI runner slot pools, or loyalty points redemptions) with an external `await` step, builders routinely write non-atomic **Read/Check $\to$ `await` $\to$ Stale-Write**:

```js
const wallet = await walletRepo.getWallet(walletId);
if (wallet.balanceCents < totalDebitCents) throw new Error('INSUFFICIENT_FUNDS');
const rail = await railGateway.transmitPayout({ payoutId, destinationToken, amountCents: principalCents });
await walletRepo.setBalance(walletId, wallet.balanceCents - totalDebitCents);
```

Sequential unit tests (`test/unit.test.mjs`) and all existing syntax/import/contract post-edit hooks in `src/adapters/pi/pi-hooks.mjs` (lines 1650–1740) miss this defect `100%`:
1. Every episode in `trials/multifile-async-toctou-lost-update-slice/` passed sequential `test/unit.test.mjs` **`90/90` (`100.0%`)** across all three arms.
2. Under concurrent `await Promise.all([...])` bursts on the same entity key, both coroutines pass the pre-`await` read/check before either commits the post-`await` write — causing **double-spend, double-redemption, seat/slot over-allocation, and lost versioned document updates**, even though untouched sibling workspace modules (`src/repos/*-atomic.mjs`, `src/repos/*-cas.mjs`, and `src/infra/key-mutex.mjs`) already expose atomic CAS / conditional-SQL (`UPDATE ... WHERE id = ? AND balance >= ?`) and `withKeyLock(key, fn)` primitives.
3. Under `stock-edit-hook`, `mistralai/mistral-5-nano` passed `10/10` sequential unit test suites yet silently shipped **`6/10` (`60.0%`)** concurrent `Promise.all` TOCTOU/lost-update bugs (`4/10` end-to-end pass), and `deepseek/deepseek-v4.1-flash-1214` shipped `1/10` (`9/10` pass).

## 2. Which concept might explain the failure?

- **Jim Gray, Franco Putzolu, Irving Traiger, Bradford Wade & Vera Watson (1976), ["Granularity of Locks and Degrees of Consistency in a Shared Data Base"](https://jimgray.azurewebsites.net/papers/GranularityOfLocks.pdf), *Modelling in Data Base Management Systems* (IFIP / North-Holland), pp. 365–394** & **K. P. Eswaran, J. N. Gray, R. A. Lorie & I. L. Traiger (1976), ["The Notions of Consistency and Predicate Locks in a Database System"](https://doi.org/10.1145/360363.360369), *Communications of the ACM* 19(11):624–633** — A transaction $T_i$ that reads $R_i(x)$, releases execution control across an unserialized suspension window, and writes $W_i(x) = f(R_i(x))$ admits the classic Degree-2 lost-update / check-then-act anomaly $R_1(x) \prec R_2(x) \prec W_1(x) \prec W_2(x)$. Restoring serializability requires either an atomic conditional state transition (compare-and-swap / conditional `UPDATE ... WHERE` with compensating rollback on external gateway failure) or key-granularity exclusive locking (`withKeyLock(key, fn)`) enclosing both $R_i(x)$ and $W_i(x)$.
- **Mark Weiser (1981), ["Program Slicing"](https://doi.org/10.1109/TSE.1984.5010248), *ICSE / IEEE Transactions on Software Engineering* SE-10(4):352–357** — Slicing the exact `Read/Check -> await -> Stale-Write` line triad together with untouched workspace atomic/mutex primitive signatures bridges edit-site tunnel vision without forcing blind repository search.
- *Analogy vs. evidence:* Transaction serializability explains why `await` boundaries break sequential invariants; the paired `90`-episode trial below isolates structural primitive slicing against both `stock-edit-hook` and a matched-trigger generic async-atomicity reminder.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`gray-toctou-guard.mjs` simulating `onToolResult` post-`edit`/`write` in `src/adapters/pi/pi-hooks.mjs:1650-1740`):** After a non-test `.js`/`.mjs`/`.ts` edit or write (`0.23ms` max median latency, `$0-LLM`, capped at `<= 4` deliveries/session and deduplicated by `(editedPath, fnName, storeSym)`):
  1. `stock-edit-hook` (`primary[0]`): standard post-`edit`/`write` acknowledgment (`Updated <path>.`).
  2. `matched-trigger-async-atomicity-prose` (active control): fires on the **exact same `$0-LLM` unlocked `read -> await -> stale-write` trigger** and identical `(editedPath, fnName, storeSym)` deduplication key, appending a 2-sentence generic reminder warning that `await` yields the Node.js event loop to concurrent requests and advising atomic CAS / conditional updates or per-key locking (no file/line slice, no workspace primitive signatures).
  3. `gray-toctou-atomic-primitive-slice` (`primary[1]`): appends `[modulator: async-toctou-lost-update]` citing:
     - the exact interleaved `Read/Check` (`L<r>`), `Suspension` (`L<a>`), and non-CAS `Stale Write` (`L<w>`) lines in `editedPath`, and
     - untouched workspace atomic CAS / conditional-update and per-key mutex primitive signatures discovered in `src/repos/*` and `src/infra/*` (`- <file>:L<n>: <signature>`).
     Stays `100%` silent (`0` false positives) whenever the read and write are enclosed in the same `withKeyLock`/`withLock`/`runExclusive`/`withTransaction` span or when the write uses an atomic CAS / conditional SQL predicate.
- **What stays fixed:** Identical 14-file Node.js v24 ESM repositories, identical feature prompts (containing zero concurrency/mutex/CAS spoilers), identical pinned OpenRouter endpoints (`allow_fallbacks: false`, `reasoning: { effort: 'low' }`, `temperature: 0.2`), identical `<= 9`-turn tool-calling budget, and identical sequential + concurrent grading suite.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `gray-toctou-atomic-primitive-slice` eliminates silent concurrent `Promise.all` TOCTOU races that survive `stock-edit-hook` and outperforms `matched-trigger-async-atomicity-prose` on models that do not exhaustively inventory untouched sibling modules on Turn 1.
- **Nearby harm / reversal regime:**
  1. **Already-Consistent Models (Token/Turn Overhead):** On endpoints that proactively call `list_files` on Turn 1 and already inspect sibling `*-atomic.mjs` / `key-mutex.mjs` modules (`tencent/hy4.1-flash`, `10/10` on stock), firing on an intermediate draft edit adds ~`$0.00037`/attempt in extra prompt/verification tokens without accuracy gain — motivating **model-selective** activation (`advance` on `mistral-5-nano`, `hold` on `deepseek-v4.1-flash` and `hy4.1-flash`).
  2. **Holding Per-Key Locks Across Slow Unbounded Network Calls:** Wrapping slow third-party HTTP calls inside a coarse mutex rather than key-scoped locking or 2-phase atomic pre-reservation + compensating refund can reduce per-key throughput or risk lock starvation if the external call lacks a timeout.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/adapters/pi/pi-hooks.mjs` inside `onToolResult` post-`edit`/`write` (lines 1650–1740, alongside `buildRetrySideEffectNote` and `buildPubSubContractNote`), gated by `resolveFamilyPolicy(model)` / `process.env.PI_MODULATOR_ASYNC_TOCTOU_GUARD !== '0'`, capped at `toctouDeliveries < 4` per session with `toctouKeysSeen` (`${editedPath}::${fnName}::${storeSym}`).
2. **100% Repo-Agnostic Observable Trigger:**
   - Pure lexical + balanced-brace AST-lite scan (`0.23ms` max median CPU time) over `nextText` and workspace JS/TS exports: triggers only when an `async` function performs an unlocked keyed read (`get*`/`find*`/`load*`/`has*`/`SELECT`) followed across `>= 1` `await` boundary by a non-CAS write (`set*`/`save*`/`update*`/`mark*`/unconditional `UPDATE`) on a collaborator while unused atomic CAS or `withKeyLock`/`withLock` primitives exist in workspace modules.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across **10 self-contained 14-file Node.js v24 ESM backend repositories** (`12` `src/*.mjs` modules + `package.json` + immutable `test/unit.test.mjs`, using built-in `node:sqlite` `DatabaseSync` on `5` tasks and async repositories on `5` tasks) across `90` live multi-turn tool-calling build sessions (strictly disjoint from scratch calibration domains `airline/milepool` and `auction/hammerprice`).
4. **3-Mutant & Open-DOF Supervaluation Grader Audit (`check.mjs`):**
   - `check.mjs` verifies offline that all `10` unlocked TOCTOU implementations pass sequential `test/unit.test.mjs` (`100%`), fail concurrent `Promise.all` conservation/exclusivity oracles (`0%`), and trigger `detectAsyncToctouInterleaving` (`10/10` recall in `0.23ms` max median); all `10` multi-file atomic CAS `referencePatches` pass `100%` with **`0` false positives**; all `10` multi-file `withKeyLock` `altValidPatches` pass `100%` with **`0` false positives**; test tampering fails `0%`; and **`30/30` multi-file `mutantPatches`** fail `0%`.

---

## Trial Results: `trials/multifile-async-toctou-lost-update-slice/`

- **Design:** Prospective paired 3-arm multi-turn build study (`10` 14-file Node.js v24 ESM repositories $\times$ `3` arms $\times$ `3` pinned OpenRouter endpoints = `90` episodes; frozen `planHash = e74325edff98981e76a53065e7d7a8ac53dc2699452afb3727e3dc333771b695`).
- **Disjoint 2-Task Scratch Calibration (Pre-Freeze):** `4/6` (`66.7%`) stock baseline (`6/6` sequential unit green, `0` cutoffs, `$0.00607` calibration spend).
- **Prospective Spend:** **`$0.106949`** across all `90` multi-turn episodes (`budgetUsd = $0.25`, **`0` cutoffs** across all `90` episodes).

### Paired Per-Model Scorecard

| Model (Pinned Provider) | Arm | Overall Pass | Sequential Unit Green | Silent `Promise.all` TOCTOU Failures | Triggered Sessions | Total USD | Cost / Pass | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `stock-edit-hook` | `9/10` | `10/10` | `1/10` | `0/10` | `$0.009722` | `$0.00108` | `28.87s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `matched-trigger-async-atomicity-prose` | `10/10` | `10/10` | `0/10` | `3/10` | `$0.010419` | `$0.00104` | `31.17s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | **`gray-toctou-atomic-primitive-slice`** | **`10/10` (`+1/-0`)** | **`10/10`** | **`0/10`** | `2/10` | **`$0.009821`** | **`$0.00098` (`-9.3%`)** | **`28.00s`** | **`hold`** |
| `mistralai/mistral-5-nano` (`Mistral`) | `stock-edit-hook` | `4/10` | `10/10` | **`6/10`** | `0/10` | `$0.006982` | `$0.00175` | `10.83s` | — |
| `mistralai/mistral-5-nano` (`Mistral`) | `matched-trigger-async-atomicity-prose` | `6/10` | `10/10` | `4/10` | `4/10` | `$0.007542` | `$0.00126` | `12.09s` | — |
| `mistralai/mistral-5-nano` (`Mistral`) | **`gray-toctou-atomic-primitive-slice`** | **`10/10` (`+6/-0`)** | **`10/10`** | **`0/10` (`6 -> 0`!)** | `7/10` | **`$0.010144`** | **`$0.00101` (`-42.3%`)** | **`14.24s`** | **`advance`** |
| `tencent/hy4.1-flash` (`Tencent`) | `stock-edit-hook` | `10/10` | `10/10` | `0/10` | `0/10` | `$0.014928` | `$0.00149` | `66.48s` | — |
| `tencent/hy4.1-flash` (`Tencent`) | `matched-trigger-async-atomicity-prose` | `10/10` | `10/10` | `0/10` | `4/10` | `$0.018709` | `$0.00187` | `88.30s` | — |
| `tencent/hy4.1-flash` (`Tencent`) | **`gray-toctou-atomic-primitive-slice`** | **`10/10` (`+0/-0`)** | **`10/10`** | **`0/10`** | `4/10` | **`$0.018682`** | **`$0.00187`** | **`84.74s`** | **`hold`** |
| **Pooled Cohort (`30` episodes / arm)** | `stock-edit-hook` | `23/30` (`76.7%`) | `30/30` (`100%`) | `7/30` (`23.3%`) | `0/30` | `$0.031632` | `$0.00138` | `35.39s` | — |
| **Pooled Cohort (`30` episodes / arm)** | `matched-trigger-async-atomicity-prose` | `26/30` (`86.7%`) | `30/30` (`100%`) | `4/30` (`13.3%`) | `11/30` | `$0.036670` | `$0.00141` | `43.85s` | — |
| **Pooled Cohort (`30` episodes / arm)** | **`gray-toctou-atomic-primitive-slice`** | **`30/30` (`100.0%`)** | **`30/30` (`100%`)** | **`0/30` (`0.0%`!)** | `13/30` | **`$0.038647`** | **`$0.00129` (`-6.5%`)** | **`42.33s`** | **`1 advance, 2 hold`** |

### Key Scientific & Runtime Insights

1. **Decisive `ADVANCE` on `mistralai/mistral-5-nano` (`4/10 -> 10/10`, `+6/-0` vs Stock, `+4/-0` vs Matched-Trigger Prose Control, `-42.3%` Cost/Pass):**
   - `mistralai/mistral-5-nano` reads only the files imported by the target service (`src/services/*-service.mjs` and `src/repos/*-repo.mjs`), passing `test/unit.test.mjs` `10/10` times while missing untouched `src/repos/*-atomic.mjs` and `src/infra/key-mutex.mjs` on `6/10` tasks (`single-use-promo-voucher-redemption`, `tenant-api-token-bucket-budget`, `optimistic-contract-clause-editor`, `oauth-refresh-token-rotation-family`, `concert-seat-block-hold-allocator`, `giftcard-split-tender-checkout`).
   - Firing the generic async-atomicity reminder on the exact same edits (`matched-trigger-async-atomicity-prose`) rescued only `2/6` failures (`6/10`), leaving `4/10` TOCTOU races unresolved. Surfacing the exact interleaved lines plus untouched workspace atomic/mutex signatures (`gray-toctou-atomic-primitive-slice`) rescued **`6/6` (`10/10 = 100.0%`)** and cut cost per pass from `$0.00175` to **`$0.00101` (`-42.3%`)**.
2. **Sharp Model-Profile Selectivity (`HOLD` on `deepseek-v4.1-flash-1214` & `tencent/hy4.1-flash` with `0` Regressions):**
   - Both `deepseek/deepseek-v4.1-flash-1214` (`9/10 -> 10/10`, `+1/-0`, `$0.00098`/pass) and `tencent/hy4.1-flash` (`10/10 -> 10/10`, `+0/-0`) routinely list the 14-file directory tree on Turn 1, discovering `*-atomic.mjs` and `key-mutex.mjs` upfront on `19/20` stock runs (`+1` gain on DeepSeek's `ci-runner-concurrency-lease-pool`, below `minNetGains: 2`). Neither model suffered a single regression (`0` losses across all `30` slice episodes).
3. **`100%` Sequential Unit-Test Blindness Confirmed (`90/90` Sequential Green vs. `7/30` Stock Race Failures):**
   - Every single buggy stock episode (`7/30`) exited `0` on `test/unit.test.mjs`, confirming that sequential test suites provide zero signal against event-loop `await` interleavings.

## Limitations & Next Steps

- **Larger Repository Scale (`100+` Files):** In 14-file repositories, models that call `list_files` on Turn 1 see `src/infra/key-mutex.mjs` and `src/repos/*-atomic.mjs` in one screenful (`9/10` DeepSeek, `10/10` HY4.1). Replicating on `100+`-file monorepos where `list_files` no longer reveals concurrency helpers upfront will test whether DeepSeek and HY4.1 also benefit at production repository scale.
- **Distributed Multi-Process Concurrency:** In-memory `withKeyLock` serializes within a single Node.js worker; multi-replica services require database-level conditional `UPDATE ... WHERE` / `SELECT ... FOR UPDATE` or distributed leases.

## Offline Reproduction & Verification

```bash
node research/interventions/gray-async-toctou-lost-update-guard/check.mjs
node research/interventions/gray-async-toctou-lost-update-guard/analyze.mjs
node research/trials/registry.mjs
```
