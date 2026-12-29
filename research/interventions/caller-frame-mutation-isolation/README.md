# Reynolds Caller-Frame Mutation Isolation & Retained-Reference Witness

## What failure did you observe, and where is the evidence?

In multi-file benchmarks across distinct model families, builders implemented snapshot-and-restore / rollback logic that restored internal object state (`this.items = savedItems`) while leaving caller-owned arrays mutated in place. Those builds passed `node --test` (`Exit code 0`), passed isolated self-review, and even tested default-constant identity (`!== DEFAULT_*`) while missing isolation of externally supplied caller collections.

In [the 120-episode prospective build study](trials/multifile-reynolds-caller-frame-isolation/observations.json) across 10 unrelated 12-file Node.js v24 ESM snapshot-and-restore services (`Array`, `Set`, and `Map` caller containers), `stock-build-loop` passed only **`7/30` (`23.3%`)** tasks (`2/10` on `meta/muse-ember-1.1`, `2/10` on `deepseek/deepseek-flash`, `3/10` on `tencent/hy4.1-flash`). Crucially:

- **`24/30` (`80.0%`)** stock builds passed every internal savepoint, repeated-restore, child-savepoint-pruning, and `DEFAULT_*` non-mutation check (`internalOkCount`: `8/10` Ember, `6/10` DeepSeek, `10/10` HY4.1).
- **`17/30` (`56.7%`)** stock builds failed **solely** on `caller_frame_mutated` (`6/10` Ember, `4/10` DeepSeek, `7/10` HY4.1): the builder cloned `DEFAULT_*` (`Array.isArray(opts.items) ? opts.items : [...DEFAULT_ITEMS]`), mutated `this.items` in place during operations, rebound `this.items = snap.items` on `restore()`, and wrote tests using inline literals (`new Service({ items: ['a'] })`) that could not observe caller-reference corruption (`24/30` stock builds wrote zero retained-reference tests).

## Which concept might explain the failure?

In John C. Reynolds's [Separation Logic: A Logic for Shared Mutable Data Structures](https://doi.org/10.1109/LICS.2002.1029817) (*IEEE LICS*, 2002) and Nicholas D. Matsakis & Felix S. Klock II's [The Rust Language](https://dl.acm.org/doi/10.1145/2663171.2663188) (*ACM HILT*, 2014; *Aliasing XOR Mutability*), a rollback operation satisfies the caller's **Frame Rule** ($\{P\} C \{Q\} \implies \{P * R\} C \{Q * R\}$) only if heap cells $R$ owned by the caller's stack frame remain disjoint ($*$) from cells mutated in place by $C$.

When an object aliases a caller-passed collection (`this.arr = opts.arr`), mutates `this.arr` in place (`.push`, `.splice`, `.sort`, `.add`, `.set`), and restores state via pointer rebinding (`this.arr = [...snap.arr]`), internal callee getters satisfy $Q$ while violating the disjointness condition $*$ on the caller's frame $R$ (**the Pointer-Rebind Illusion of Rollback**). Existing `hoare-shared-mutable-export-guard` tracks only module-level `export const DEFAULT_*` constants, and builders pass inline literals in tests instead of retaining `const callerRef = [...]` across the operation + restore cycle.

- **Analogy**: Separation Logic proves heap disjointness statically; `caller-frame-guard.mjs` performs `< 3 ms` (`$0-LLM`) value-branch dataflow on `src/*` edits (`splitTopLevelValueBranches` -> in-place mutation -> pointer rebind) and balanced-call lexical verification on `tests/*.test.mjs` (`hasRetainedCallerReferenceTest`).
- **Evidence tested here**: Four-arm comparison isolating (1) unguided `stock-build-loop`, (2) upfront three-boundary ownership prose adapted from [`aliasing-xor-mutability`](../aliasing-xor-mutability/README.md), (3) non-blocking `$0-LLM` post-edit + post-test runtime slices (`reynolds-caller-frame-advisory`), and (4) `$0-LLM` runtime slices plus a 1-shot finish hold (`reynolds-caller-frame-witness-gate`).

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**:
  - `stock-build-loop` (`primary[0]`): Multi-turn 12-file build loop (`read_file`, `grep_files`, `edit_file`, `run_shell_test` running native `node --test`, `finish`) with no ownership prompt or runtime guard notes.
  - `upfront-aliasing-xor-prose`: Appends Matsakis & Klock's three-boundary ownership firewall (Ingress, Egress, and Checkpoint/Restore detachment via defensive copies or `structuredClone`) to the upfront system prompt.
  - `reynolds-caller-frame-advisory`: Appends a `$0-LLM` (`< 3 ms`) `[modulator: caller-frame-ownership]` diagnostic onto `edit_file` results when a domain module passes an uncloned parameter/option branch into a field mutated in place (naming ingress line, mutation line, and pointer-rebind restore line), and appends a 1-shot `[modulator: unverified-caller-reference]` reminder onto passing `node --test` runs when no non-baseline test retains an external caller container variable across an SUT call and asserts on it afterward. Never holds `finish`.
  - `reynolds-caller-frame-witness-gate` (`primary[1]`): Identical post-edit and post-test `$0-LLM` notes as `reynolds-caller-frame-advisory`, plus a 1-shot pre-finish `[modulator: caller-frame-witness-hold]` gate if `finish` is called beforeTurn 12 while either a source hazard remains or no retained-reference witness test exists.
- **At what moment**: Upfront system prompt (`upfront-aliasing-xor-prose`), post-edit / post-passing-test `tool_result` (`advisory` and `witness-gate`), and pre-finish `finish` tool call (`witness-gate`).
- **What stays fixed**: Identical 10 unrelated 12-file Node.js v24 ESM tasks (`tasks-part1.mjs`, `tasks-part2.mjs`; `10/10` pointer-rebind illusions caught, `30/30` mutants rejected, `5/5` false-positive reversal controls silent in `check.mjs`), official DeepSeek API (`deepseek/official`) and pinned OpenRouter routes (`meta` with `strict: false`, `tencent/fp8`, `allow_fallbacks: false`), `reasoning_effort: "high"`, `temperature: 0.2`, `max_tokens: 16384`, `<= 12` turns, and an identical four-probe grader (`evaluator.mjs`: protected baseline integrity, native `node --test`, `verifyInternalAndDefaultProbe`, and `verifyCallerFrameOracle`).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in `trials/multifile-reynolds-caller-frame-isolation/plan.json` (`planHash = 1a834698ba426163af7983ea8663c9c0135a7f31611535915711b04454595529`): `>= 2` valid net task gains (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`), `extraUsdPerAttempt <= $0.03`, and `extraMeanMs <= 90000 ms` versus `stock-build-loop`.
- **Where it could cause harm**:
  1. **Upfront ownership-prose token bloat and checkpoint breakage**: Adding broad upfront three-boundary ownership rules increased output tokens by `+54%` to `+100%` across all three models (`81.8k -> 126.1k` on Ember, `59.8k -> 103.2k` on DeepSeek, `62.0k -> 123.8k` on HY4.1) and collapsed completion from `7/30` to **`2/30`** (`0/10` Ember, `2/10` DeepSeek, `0/10` HY4.1), extending the `HY4.1 Flash` checkpoint regression observed earlier in single-file `aliasing-xor-mutability`.
  2. **Turn-ceiling sensitivity on `marathoner` models (`deepseek/deepseek-flash`)**: Under a `<= 12`-turn cap where DeepSeek averaged `11.8` turns, `reynolds-caller-frame-advisory` lifted DeepSeek from `2/10 -> 6/10`, whereas `reynolds-caller-frame-witness-gate` scored `2/10` (`8` `unfinished_turn_cap`, `0` `caller_frame_mutated`). Notably, `witnessHoldsFired` was **`0`** across all 30 `witness-gate` episodes because the post-edit/post-test `$0-LLM` notes had already driven retained-reference tests to `29/30` before `finish` was ever called—meaning the `6/10` vs `2/10` spread on DeepSeek reflects Turn-12 boundary variance (`temperature: 0.2`, `repeats: 1`) rather than finish-gate rejections.

---

## Trial Results (`trials/multifile-reynolds-caller-frame-isolation/`)

Pre-registered prospective 10-task × 4-arm × 3-model benchmark (`120` live episodes, `repeats: 1`, `0` cutoffs, `0` invalid replies, total spend **`$0.6266`** against `$2.50` budget).

### Paired Scorecard, Caller-Frame Escapes, Retained-Reference Witnesses, and Output Tokens

| Model (Pinned Route) | `stock-build-loop` (`primary[0]`) | `upfront-aliasing-xor-prose` | `reynolds-caller-frame-advisory` | `reynolds-caller-frame-witness-gate` (`primary[1]`) | `caller_frame_mutated` (`stock` $\to$ `prose` $\to$ `adv` $\to$ `gate`) | Retained-Ref Tests (`stock` $\to$ `prose` $\to$ `adv` $\to$ `gate`) | Output Tokens (`stock` / `prose` / `adv` / `gate`) | Cost / Pass (`stock` $\to$ `gate`, Ratio) | Primary Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | `2/10` (`$0.0340`) | `0/10` (`$0.0515`) | **`9/10`** (`$0.0351`) | **`10/10`** (`$0.0330`) | `6` $\to$ `0` $\to$ **`0`** $\to$ **`0`** | `1/10` $\to$ `9/10` $\to$ **`10/10`** $\to$ **`10/10`** | `81.8k` / `126.1k` / `84.9k` / **`80.2k`** | `$0.0170` $\to$ **`$0.0033`** (**`0.19x`**) | **`advance`** (`+8 / -0`) |
| `deepseek/deepseek-flash` (`deepseek/official`) | `2/10` (`$0.0853`) | `2/10` (`$0.1416`) | **`6/10`** (`$0.0989`) | `2/10` (`$0.0935`) | `4` $\to$ `0` $\to$ **`0`** $\to$ **`0`** | `2/10` $\to$ `7/10` $\to$ **`10/10`** $\to$ **`10/10`** | `59.8k` / `103.2k` / `70.5k` / `65.9k` | `$0.0426` $\to$ `$0.0467` (`1.10x`; **`$0.0165` / `0.39x` on `adv`**) | **`retire`** (`+2 / -2` on `gate`; **`+4` net on `adv`**) |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `3/10` (`$0.0109`) | `0/10` (`$0.0203`) | **`7/10`** (`$0.0111`) | **`6/10`** (`$0.0115`) | `7` $\to$ `0` $\to$ **`0`** $\to$ **`0`** | `3/10` $\to$ `8/10` $\to$ **`9/10`** $\to$ **`9/10`** | `62.0k` / `123.8k` / `64.3k` / `66.7k` | `$0.0036` $\to$ **`$0.0019`** (**`0.53x`**; **`$0.0016` / `0.44x` on `adv`**) | **`advance`** (`+4 / -1`) |
| **Pooled (`30` builds / arm)** | **`7/30` (`23.3%`)** | **`2/30` (`6.7%`)** | **`22/30` (`73.3%`)** | **`18/30` (`60.0%`)** | **`17/30`** $\to$ `0/30` $\to$ **`0/30`** $\to$ **`0/30`** | `6/30` $\to$ `24/30` $\to$ **`29/30`** $\to$ **`29/30`** | `203.5k` / `353.0k` / `219.8k` / `212.8k` | — | **2 `advance`, 1 `retire`** |

### Key Mechanistic Findings

1. **Elimination of the Pointer-Rebind Illusion (`17/30 -> 0/60`)**: Across the 30 unguided `stock-build-loop` builds, `17` completed confidently with green tests and intact `DEFAULT_*` exports while mutating caller-owned `Array`, `Set`, or `Map` containers in place. Across all `60` runtime-slice builds (`reynolds-caller-frame-advisory` + `reynolds-caller-frame-witness-gate`), **`caller_frame_mutated` dropped to `0/60` (`0.0%`)**, and executable retained-reference tests (`const callerRef = [...]; ... assert.deepEqual(callerRef, ...)`) rose from **`6/30` (`20.0%`) to `58/60` (`96.7%`)**.
2. **Post-edit + post-test `$0-LLM` localization did the work without holding `finish`**: `editSlicesFired` triggered once on `10/10` tasks across all three models, `testRemindersFired` triggered `1–2` times per 10-task arm when initial tests omitted a retained caller variable, and `witnessHoldsFired` was **`0`** on every model because builders had already detached ingress aliases and added retained-reference assertions before calling `finish`. Consequently, the lighter **`reynolds-caller-frame-advisory` arm improved every model simultaneously** (`2/10 -> 9/10` on Ember, `2/10 -> 6/10` on DeepSeek, `3/10 -> 7/10` on HY4.1; **`22/30` vs `7/30` stock**) with only `+8.0%` pooled output tokens (`219.8k` vs `203.5k`).
3. **Why localized runtime slicing beat upfront `aliasing-xor-mutability` prose (`22/30` vs `2/30`)**: In multi-file repositories with `Set`, `Map`, and multi-savepoint pruning invariants, an upfront three-boundary ownership prompt caused models to over-clone or rewrite unrelated structures (`+73.5%` pooled output tokens, `353.0k` vs `203.5k`), producing `6` broken internal savepoint implementations and `22` turn-cap stalls. Naming the exact `file:line` where an external branch flowed uncloned into an in-place mutation fixed the ownership defect surgically without destabilizing surrounding code.

## Limitations & Runtime Promotion Guidance

- Evaluated on 10 unrelated 12-file Node.js v24 ESM tasks under `<= 12` turns (`120` episodes, `repeats: 1`). DeepSeek's `6/10` (`advisory`) vs `2/10` (`witness-gate`) divergence occurred with `witnessHoldsFired = 0` near the 12-turn ceiling (`meanTurns = 11.8`), so a larger turn budget or `repeats >= 3` would narrow that gap.
- `detectCallerFrameMutationHazards` currently analyzes JavaScript/TypeScript source and `node:test`/Vitest/Jest test syntax; Python (`list`/`dict`/`set` parameter aliasing), Go (caller slice backing-array mutation via `append`/index writes), and Rust/Java equivalents require per-language AST/lexical adapters.
- **No `src/` runtime defaults are modified in this PR.** If promoted to Modulator runtime in a subsequent change, **prefer the non-blocking `$0-LLM` `reynolds-caller-frame-advisory` form** (or gate any finish hold strictly to `pacingStyle: "sprinter"`), since the non-blocking slice delivered `22/30` (`73.3%`) across all three personalities with zero finish-hold latency risk on `marathoner` builders.

## Offline Reproduction & Verification

```bash
node research/interventions/caller-frame-mutation-isolation/check.mjs
node research/interventions/caller-frame-mutation-isolation/analyze.mjs
node research/trials/registry.mjs
```
