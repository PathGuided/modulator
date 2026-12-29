# Compositional Lifecycle Falsifier

## What failure did you observe, and where is the evidence?

In multi-method stateful services (such as unit-of-work ORM sessions, package consumer graphs, and transactional staging buffers), frontier builders like Opus frequently combine independently specified operations—`refresh/sync -> stage/mutate -> rollback/abort -> retry & commit`—in a single execution trace on one instance, whereas workhorse builders often verify each method in separate unit tests on fresh instances. Compartmentalized tests confirm each operation under anticipated initial conditions while leaving residual cross-module state (secondary reservation ledgers, exclusivity indexes, cursor watermarks, or wiped baseline sets) undetected across rollback-and-retry transitions.

We evaluated two linked prospective 4-arm paired trials (`80` live episodes total) on `meta/muse-ember-1.1` across 10 unrelated 12-file Node.js v24 ESM workspaces:

1. [Trial 1 (`trials/ember-compositional-lifecycle/`)](trials/ember-compositional-lifecycle/observations.json): Tested a `$0-LLM` post-test phase-sequence detector (`mutate -> abort -> retry -> commit`) and 1-shot pre-finish gate on specifications that explicitly reminded the builder of the cross-phase invariant (`8/10` stock $\to$ `9/10` gate and `9/10` upfront prose, `8/10` advisory; **`hold`**).
2. [Follow-Up Trial 2 (`trials/ember-compositional-invariant-retention/`)](trials/ember-compositional-invariant-retention/observations.json): Stripped prompt-level invariant spoilers, renamed collaborator reset helpers to plausible staging-scoped names (`clearHolds`, `releaseHolds`, `clearStagedAliases`), and added a lexical check for four phases and an exception check in one test block. The detector found qualifying traces in `0/10` stock, `9/10` advisory and `10/10` gate episodes. Passes were `9/10` for stock, prose and advisory, and `7/10` for the gate arm (**`retire`**).

## Which concept might explain the failure?

In Tsun S. Chow's [Testing Software Design Modeled by Finite-State Machines](https://doi.org/10.1109/TSE.1978.231496) (*IEEE Transactions on Software Engineering*, SE-4(3), 1978) and Koen Claessen & John Hughes's [QuickCheck: A Lightweight Tool for Random Testing of Haskell Programs](https://doi.org/10.1145/351240.351266) (*ICFP*, 2000), transition coverage over isolated length-1 paths from the initial state $s_0$ cannot distinguish a true state rollback ($s_0 \xrightarrow{\text{sync}} s_1 \xrightarrow{\text{mutate}} s_2 \xrightarrow{\text{abort}} s_1$) from a partial reset ($s_2 \xrightarrow{\text{abort}} s_1'$) that either leaves dirty secondary state behind or over-clears the $s_1$ baseline. Only a suffix trace $s_1' \xrightarrow{\text{mutate}} s_2' \xrightarrow{\text{commit}} s_3$ on the **same receiver instance** falsifies state-restoration defects.

- **Analogy**: Rather than generating full $W$-method characterizing sets over an explicit FSM specification, `compositional-guard.mjs` classifies exported class methods lexically into four lifecycle roles (`sync`, `mutate`, `abort`, `commit`) and checks whether any single `test(...)` block invokes `mutate -> abort -> (mutate|sync) -> commit` (and in Trial 2, `sync -> mutate -> abort -> retry -> commit` paired with an exception/invariant assertion) on the same receiver variable.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes across the four arms**:
  - `stock-build-loop` (`primary[0]`): Standard 12-file ESM build loop (`read_file`, `grep_files`, `edit_file`, `run_shell_test` via `node --test`, `finish`) with no compositional testing prose or runtime diagnostics.
  - `upfront-compositional-prose`: Appends a static system-prompt rule instructing the builder to combine refresh/sync, mutation, rollback/abort, and retry/commit in a single execution trace on the same instance.
  - `compositional-trace-advisory`: Appends a non-blocking `$0-LLM` (`< 3 ms`) post-test note (`[modulator: compartmentalized-lifecycle-tests]` in Trial 1; `[modulator: missing-post-rollback-baseline-falsifier]` in Trial 2) once per episode when `node --test` exits `0` on a multi-phase class without a qualifying compositional trace.
  - `compositional-falsifier-gate` (`primary[1]`): Emits the post-test diagnostic plus a 1-shot pre-finish `[modulator: compositional-falsifier-hold]` gate holding `finish` at most once when no single test block composes the required lifecycle trace.
- **At what moment**: Post-passing-test `tool_result` boundary (`evaluateCompositionalTestRun`) and first `finish` call (`evaluateCompositionalFinishGate`).
- **What stays fixed**: Identical 10 disjoint 12-file Node.js v24 ESM tasks per trial (`tasks-part1.mjs`, `tasks-part2.mjs`, `tasks-trial2.mjs`; `60/60` cross-phase residual-state and baseline-wipe mutants rejected in `check.mjs`, `3` silent reversal controls), pinned single-provider OpenRouter `meta` route (`strict: false`, `allow_fallbacks: false`, `reasoning: { effort: "high" }`, `temperature: 0.2`, `max_tokens: 16384`), `<= 14` turns, and identical two-stage grading (`evaluator.mjs`).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in `trials/ember-compositional-lifecycle/plan.json` (`planHash = 1ce1b07564e62fc6e26b80483dba71b123c27ec71bdc1c16b24cdb2d03083496`) and `trials/ember-compositional-invariant-retention/plan.json` (`planHash = 885b3d316b74a635b3fd85cdd4f23e513d8ad24415c7dd777dceb5920c80881d`): `minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `extraUsdPerAttempt <= $0.025`, and `extraMeanMs <= 60000 ms` on `compositional-falsifier-gate` versus `stock-build-loop`.
- **Where it could cause harm**:
  1. Blocking `finish` on a sprinter model when the implementation is already functionally sound can consume remaining turns on test rewriting and push multi-file builds into `unfinished_turn_cap`.
  2. A test can assert a conflict before `cancelDraft()` and never check that baseline vouchers remain unavailable after cancellation. The detector accepts an exception check anywhere in the block.

---

## Trial Results

### Trial 1: Explicit-Invariant Multi-Phase Lifecycle (`trials/ember-compositional-lifecycle/`)

`40` live paired episodes (`4` arms × `10` tasks, `repeats: 1`, `<= 14` turns, `0` cutoffs, `0` invalid replies, total spend **`$0.1380`** against `$1.00` budget).

| Arm | Passes (`/10`) | Isolated Probe OK | `compositional_broken` | `unfinished_turn_cap` | Compositional Trace Written | Mean Turns | Output Tokens | Spend (`$/pass`) | Paired $\Delta$ vs `stock` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `stock-build-loop` (`primary[0]`) | `8/10` | `9/10` | `1` | `1` | `8/10` | `9.7` | `84,118` | `$0.0340` (`$0.00425`) | — |
| `upfront-compositional-prose` | **`9/10`** | **`10/10`** | `1` | `0` | **`10/10`** | `9.8` | **`83,057`** (`-1.3%`) | `$0.0337` (`$0.00375`) | `+1 / -0` |
| `compositional-trace-advisory` | `8/10` | `9/10` | `1` | `1` | **`10/10`** | `10.1` | `83,559` (`-0.7%`) | `$0.0340` (`$0.00425`) | `+0 / -0` |
| `compositional-falsifier-gate` (`primary[1]`) | **`9/10`** | **`10/10`** | `1` | `0` | **`10/10`** | `10.7` | `88,427` (`+5.1%`) | `$0.0363` (**`$0.00403`**, `0.95x`) | **`+1 / -0` (`hold`)** |

### Follow-Up Trial 2: Un-Primed Specs & Staging-Named Collaborator Resets (`trials/ember-compositional-invariant-retention/`)

`40` live paired episodes (`follows: "compositional-lifecycle-falsifier/ember-compositional-lifecycle"`, `<= 14` turns, `0` cutoffs, `0` invalid replies, total spend **`$0.1377`** against `$1.00` budget).

| Arm | Passes (`/10`) | Isolated Probe OK | `compositional_broken` | `unfinished_turn_cap` | Full Retention Trace Written | Mean Turns | Output Tokens | Spend (`$/pass`) | Paired $\Delta$ vs `stock` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `stock-build-loop` (`primary[0]`) | **`9/10`** | **`10/10`** | `1` | `0` | `0/10` | **`9.4`** | `78,583` | `$0.0318` (`$0.00353`) | — |
| `upfront-compositional-prose` | **`9/10`** | **`10/10`** | `1` | `0` | `9/10` | `9.8` | **`78,527`** (`-0.1%`) | `$0.0321` (`$0.00357`) | `+0 / -0` |
| `compositional-trace-advisory` | **`9/10`** | **`10/10`** | `1` | `0` | `9/10` | `11.7` | `83,688` (`+6.5%`) | `$0.0355` (`$0.00394`) | `+0 / -0` |
| `compositional-falsifier-gate` (`primary[1]`) | `7/10` | `8/10` | `1` | `2` | **`10/10`** | `12.8` | `91,860` (`+16.9%`) | `$0.0383` (`$0.00548`, `1.55x`) | **`+0 / -2` (`retire`)** |

### Key Findings Across 80 Episodes

1. **The gate arm lost two passes without holding finish.** In Trial 2, `retention-package-alias-consumer-graph` and `retention-stream-offset-abort-replay` passed under stock and hit the turn cap under the gate. Mean turns rose from 9.4 to 12.8. The gate arm issued ten post-test reminders in Trial 2, but `witnessHoldsFired` was zero across all 20 gate episodes. These data cannot attribute either loss to blocking `finish`.
2. **Both voucher tasks failed in all four arms.** The detector flagged a trace in all four `cart-voucher-reprice-cancel-reapply` episodes and three of four `retention-cart-voucher-cancel-reapply` episodes. All eight failed the interaction oracle. The flag records a call pattern without locating the baseline check. The observations omit test source, so the exact assertion order is unknown.

## Limitations

- Single-repeat (`repeats: 1`) evaluation on `meta/muse-ember-1.1` under `<= 14` turns.
- These trials used small workspaces. The observations do not record which collaborator files the builder inspected or in what order.

## Offline Reproduction & Verification

```bash
node research/interventions/compositional-lifecycle-falsifier/check.mjs
node research/interventions/compositional-lifecycle-falsifier/analyze.mjs
node research/trials/registry.mjs
```
