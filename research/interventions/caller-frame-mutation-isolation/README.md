# Reynolds Caller-Frame Mutation Isolation & Retained-Reference Witness

## What failure did you observe, and where is the evidence?

In multi-file benchmarks across distinct model families, builders implemented snapshot-and-restore / rollback logic that restored internal object state (`this.items = savedItems`) while leaving caller-owned arrays mutated in place. Those builds passed `node --test` (`Exit code 0`), passed isolated self-review, and even tested default-constant identity (`!== DEFAULT_*`) while missing isolation of externally supplied caller collections.

In [the 120-episode prospective build study](trials/multifile-reynolds-caller-frame-isolation/observations.json) across 10 unrelated 12-file Node.js v24 ESM snapshot-and-restore services (`Array`, `Set`, and `Map` caller containers), `stock-build-loop` passed only **`7/30` (`23.3%`)** tasks (`2/10` on `meta/muse-ember-1.1`, `2/10` on `deepseek/deepseek-flash`, `3/10` on `tencent/hy4.1-flash`).

- **24 of 30** stock builds passed the workspace tests and internal/default probe (8 Ember, 6 DeepSeek, 10 HY4.1). The other six reached the turn limit without finishing.
- **17 of those 24** failed the caller check (6 Ember, 4 DeepSeek, 7 HY4.1). The naive patches in the task fixtures reproduce one way this can happen. A service mutates a caller-owned collection and then restores its own state by rebinding the field. A test that passes an inline literal cannot inspect the original collection afterward.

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
  1. **Upfront prose and completion.** The prose arm used 73.5% more output tokens than stock (353.0k vs 203.5k) and passed 2/30 builds. Of the other 28 attempts, 22 reached the turn cap and six failed the internal/default probe. The observations do not identify which edits account for the extra tokens or the failures.
  2. **Turn limits.** DeepSeek passed 6/10 advisory builds and 2/10 gate builds. The other four and eight attempts, respectively, reached the turn cap. Both arms averaged 11.8 turns on this model. No hold fired, so the difference cannot be attributed to a hold consuming a turn.

---

## Trial Results (`trials/multifile-reynolds-caller-frame-isolation/`)

Pre-registered prospective 10-task × 4-arm × 3-model benchmark (`120` live episodes, `repeats: 1`, `0` cutoffs, `0` invalid replies, total spend **`$0.6266`** against `$2.50` budget).

### Paired scorecard

The scorecard counts outcomes per assigned attempt. The `caller_frame_mutated` column counts failure labels. Only builds that finished and passed the workspace tests and internal/default probe reached the caller check. Retained-reference matches count test source patterns detected by `hasRetainedCallerReferenceTest` before the grader checks completion or runs tests.

| Model (Pinned Route) | `stock-build-loop` (`primary[0]`) | `upfront-aliasing-xor-prose` | `reynolds-caller-frame-advisory` | `reynolds-caller-frame-witness-gate` (`primary[1]`) | `caller_frame_mutated` (`stock` $\to$ `prose` $\to$ `adv` $\to$ `gate`) | Retained-reference matches (`stock` $\to$ `prose` $\to$ `adv` $\to$ `gate`) | Output Tokens (`stock` / `prose` / `adv` / `gate`) | Cost / Pass (`stock` $\to$ `gate`, Ratio) | Primary Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | `2/10` (`$0.0340`) | `0/10` (`$0.0515`) | **`9/10`** (`$0.0351`) | **`10/10`** (`$0.0330`) | `6` $\to$ `0` $\to$ **`0`** $\to$ **`0`** | `1/10` $\to$ `9/10` $\to$ **`10/10`** $\to$ **`10/10`** | `81.8k` / `126.1k` / `84.9k` / **`80.2k`** | `$0.0170` $\to$ **`$0.0033`** (**`0.19x`**) | **`advance`** (`+8 / -0`) |
| `deepseek/deepseek-flash` (`deepseek/official`) | `2/10` (`$0.0853`) | `2/10` (`$0.1416`) | **`6/10`** (`$0.0989`) | `2/10` (`$0.0935`) | `4` $\to$ `0` $\to$ **`0`** $\to$ **`0`** | `2/10` $\to$ `7/10` $\to$ **`10/10`** $\to$ **`10/10`** | `59.8k` / `103.2k` / `70.5k` / `65.9k` | `$0.0426` $\to$ `$0.0467` (`1.10x`; **`$0.0165` / `0.39x` on `adv`**) | **`retire`** (`+2 / -2` on `gate`; **`+4` net on `adv`**) |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `3/10` (`$0.0109`) | `0/10` (`$0.0203`) | **`7/10`** (`$0.0111`) | **`6/10`** (`$0.0115`) | `7` $\to$ `0` $\to$ **`0`** $\to$ **`0`** | `3/10` $\to$ `8/10` $\to$ **`9/10`** $\to$ **`9/10`** | `62.0k` / `123.8k` / `64.3k` / `66.7k` | `$0.0036` $\to$ **`$0.0019`** (**`0.53x`**; **`$0.0016` / `0.44x` on `adv`**) | **`advance`** (`+4 / -1`) |
| **Pooled (`30` builds / arm)** | **`7/30` (`23.3%`)** | **`2/30` (`6.7%`)** | **`22/30` (`73.3%`)** | **`18/30` (`60.0%`)** | **`17/30`** $\to$ `0/30` $\to$ **`0/30`** $\to$ **`0/30`** | `6/30` $\to$ `24/30` $\to$ **`29/30`** $\to$ **`29/30`** | `203.5k` / `353.0k` / `219.8k` / `212.8k` | — | **2 `advance`, 1 `retire`** |

### Caller check coverage

| Arm | Attempts | Unfinished | Failed internal/default probe | Reached caller check | Failed caller check |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 30 | 6 | 0 | 24 | 17 |
| Upfront prose | 30 | 22 | 6 | 2 | 0 |
| Advisory | 30 | 7 | 1 | 22 | 0 |
| Witness gate | 30 | 12 | 0 | 18 | 0 |

All **40** advisory and gate builds that reached the caller check passed it. Caller isolation remains unknown for the other **20** builds. The same limitation applies to the 28 prose builds that skipped the check.

The detector found a retained-reference pattern in 6/30 stock builds and 58/60 advisory and gate builds. Seventeen of those 58 matches came from unfinished builds. A match alone cannot establish that a test ran or exercised rollback. For example, the stock HY4.1 build for `lexical-scope-symbol-table` matched the pattern and still failed the caller check.

The advisory arm passed 22/30 builds compared with 7/30 for stock, with gains on each model and 8.0% more output tokens overall. The two runtime arms recorded 60 edit diagnostics and nine test reminders. The study does not separate their effects.

## Limitations & Runtime Promotion Guidance

- The gate recorded zero holds. All 18 finished gate builds matched the retained-reference pattern, but seven finished on turn 12, when the study no longer applied the hold. With one run per task, model and arm, the effect of an actual hold and the reason for the DeepSeek gap remain open questions.
- `detectCallerFrameMutationHazards` currently analyzes JavaScript/TypeScript source and `node:test`/Vitest/Jest test syntax; Python (`list`/`dict`/`set` parameter aliasing), Go (caller slice backing-array mutation via `append`/index writes), and Rust/Java equivalents require per-language AST/lexical adapters.
- This study leaves runtime defaults unchanged. The advisory arm is a candidate for a follow-up with repeated trials and varied turn budgets. Evaluating the added value of a hold requires cases where the gate actually intervenes.

## Offline Reproduction & Verification

```bash
node research/interventions/caller-frame-mutation-isolation/check.mjs
node research/interventions/caller-frame-mutation-isolation/analyze.mjs
node research/trials/registry.mjs
```
