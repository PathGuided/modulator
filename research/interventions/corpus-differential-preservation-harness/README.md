# Corpus-Differential Behavior-Preservation Harness

## What failure did you observe, and where is the evidence?

When implementing code, query, template, or configuration transformations (codemods, SQL bind rewriters, JSONC/INI/dotenv compilers, HTML minifiers, CSV redactors, and GraphQL field migrators), frontier builders like Opus frequently build disposable differential harnesses against existing repository files (for example, checking 56,845 renames across existing OXC source files), whereas workhorse builders test 2–4 hand-written inline strings matching the syntax cases they anticipated. Shortcut regexes pass toy literals while corrupting comments, escaped quotes, multiline fields, fenced blocks, or argument values present in real multi-construct files.

We ran three linked prospective 4-arm paired trials (`120` live episodes total) across 10 unrelated 12-file Node.js v24 ESM transformation workspaces on `meta/muse-ember-1.1` and `deepseek/deepseek-flash`:

1. [Trial 1 (`trials/ember-corpus-differential/`)](trials/ember-corpus-differential/observations.json): Opening prompt listed all 12 workspace paths including `corpus/*` (`40` episodes on `meta/muse-ember-1.1`). Stock passed **`9/10`** (`4/10` corpus sweeps, `1` `length_cutoff`), `$0-LLM` `corpus-differential-advisory` preserved **`9/10`** (`7/10` sweeps, `+1.1%` output tokens), while `upfront-differential-prose` (`+37.2%` output tokens) and `corpus-differential-experiment-gate` (`primary[1]`) both fell to **`7/10`** (**`retire`**).
2. [Follow-Up Trial 2 (`trials/ember-unprimed-corpus-differential/`)](trials/ember-unprimed-corpus-differential/observations.json): Replaced Task 1's cutoff-inducing full JS identifier renamer with `unprimed-esm-import-alias-codemod`, removed lexical-hazard spoilers from `userSpec`, and omitted `corpus/*` filenames from the opening prompt (`list_files` discovery required; `40` episodes on `meta/muse-ember-1.1`). Spontaneous stock corpus sweeps fell to **`2/10`** (`6/10` passes). Turn-1 `upfront-differential-prose` drove early `corpus/*` discovery (`9/10` sweeps) and lifted passes from **`6/10` $\to$ `8/10`** (`0.93x` cost/pass), whereas late post-test `corpus-differential-advisory` (`primary[1]`, `testRemindersFired = 10/10`) triggered late-turn parser rewrites (`203,605` output tokens, `4` `unfinished_turn_cap`) and scored **`5/10`** (**`retire`**).
3. [Follow-Up Trial 3 (`trials/deepseek-corpus-differential-verification/`)](trials/deepseek-corpus-differential-verification/observations.json): Cross-model verification of the un-primed Trial 2 benchmark on official `deepseek/deepseek-flash` (`40` episodes). Stock DeepSeek explored `list_files("")` spontaneously (`8/10` corpus sweeps, `4/10` passes under `<= 14` turns). Turn-1 `upfront-differential-prose` (`primary[1]`) inflated reasoning tokens by **`+53.0%`** and output tokens by **`+39.7%`**, collapsing completion from **`4/10` $\to$ `1/10`** (**`retire`**), while `$0-LLM` `corpus-differential-experiment-gate` scored **`6/10`** (`0.74x` cost/pass, `9/10` corpus sweeps).

## Which concept might explain the failure?

In William M. McKeeman's [Differential Testing for Software](https://www.hpl.hp.com/hpjournal/dtj/vol10num1/vol10num1art3.pdf) (*Digital Technical Journal*, 10(1), 1998) and Tsong Yueh Chen, S. C. Cheung, & S. M. Yiu's *Metamorphic Testing: A New Approach for Generating Next Test Cases* (HKUST-CS98-01, 1998), a source-to-source or format-preserving transformation $T$ over a real multi-construct corpus $\mathcal{C}$ exposes parser/scanner shortcuts via metamorphic preservation relations—parse validity, non-target token invariance (comments, string literals, raw blocks), evaluation equivalence, and idempotence $T(T(x)) = T(x)$—without requiring hand-crafted expected outputs for every construct interaction.

- **Analogy**: `differential-guard.mjs` detects transformation workspaces containing `corpus/*` files in `< 3 ms` (`$0-LLM`) and checks whether passing non-baseline tests sweep `>= 2` repository `corpus/*` files (`readdirSync("corpus")` or explicit multi-file `readFileSync` assertions).

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes across the four arms**:
  - `stock-build-loop` (`primary[0]`): Standard 12-file ESM build loop (`list_files` in Trials 2–3, `read_file`, `grep_files`, `edit_file`, `run_shell_test` via `node --test`, `finish`) with no differential testing prose or runtime guards.
  - `upfront-differential-prose` (`primary[1]` in Trial 3): Appends a Turn-1 system-prompt rule instructing the builder not to rely solely on hand-written toy strings and to verify behavior preservation across real multi-construct repository files.
  - `corpus-differential-advisory` (`primary[1]` in Trial 2): Appends a non-blocking `$0-LLM` (`< 3 ms`) `[modulator: toy-literal-only-transform-tests]` note once per episode when `node --test` exits `0` with `< 2` `corpus/*` files swept.
  - `corpus-differential-experiment-gate` (`primary[1]` in Trial 1): Emits the post-test diagnostic plus a 1-shot pre-finish `[modulator: corpus-differential-hold]` gate requiring a `corpus/*` differential sweep.
- **At what moment**: Turn-1 system prompt (`upfront-differential-prose`), post-passing-test `tool_result` boundary (`evaluateDifferentialTestRun`), and first `finish` call (`evaluateDifferentialFinishGate`).
- **What stays fixed**: Identical 10 disjoint 12-file Node.js v24 ESM transformation tasks per design (`60/60` regex/shortcut mutants pass `verifyToyCasesProbe` yet fail `verifyCorpusDifferentialOracle` in `check.mjs`, reversal controls silent), pinned OpenRouter `meta` route for `meta/muse-ember-1.1` and official `deepseek/official` route for `deepseek/deepseek-flash`, `<= 14` turns, and identical grading (`evaluator.mjs`).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in each trial's `plan.json` (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`): sweeping existing multi-construct repository files exposes shortcut regexes that pass synthetic inline toy strings.
- **Where it could cause harm**:
  1. **Late post-test architectural reversal (`sprinter` risk):** Discovering `corpus/*` *after* building and passing unit tests on a regex architecture forces a full state-machine rewrite on Turns 11–14, exhausting the turn cap.
  2. **Upfront reasoning over-deliberation (`marathoner` risk):** Static upfront differential-testing prose causes deliberate `marathoner` builders (`deepseek/deepseek-flash`) to over-plan and hit single-turn `16,384`-token length cutoffs or `14`-turn caps (`4/10 -> 1/10`).

---

## Trial Results

### Summary Across All 3 Linked Trials (`120` Live Episodes)

| Trial & Model (Pinned Route) | `stock-build-loop` (`primary[0]`) | `upfront-differential-prose` | `corpus-differential-advisory` | `corpus-differential-experiment-gate` | Corpus Sweeps (`stock` / `prose` / `adv` / `gate`) | Output Tokens (`stock` $\to$ `prose` $\to$ `adv` $\to$ `gate`) | Primary Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Trial 1** (`ember-corpus-differential`, Primed) — `meta/muse-ember-1.1` | **`9/10`** (`$0.0548`) | `7/10` (`$0.0773`) | **`9/10`** (`$0.0573`) | `7/10` (`$0.0605`, `primary[1]`) | `4` / `9` / `7` / `9` | `143k` $\to$ `197k` (**`+37.2%`**) $\to$ `145k` $\to$ `153k` | **`retire`** (`+0 / -2` on gate) |
| **Trial 2** (`ember-unprimed-corpus-differential`, Un-Primed) — `meta/muse-ember-1.1` | `6/10` (`$0.0603`) | **`8/10`** (`$0.0750`, **`0.93x`** `$/pass`) | `5/10` (`$0.0793`, `primary[1]`) | `6/10` (`$0.0701`) | `2` / **`9`** / `8` / `8` | `158k` $\to$ `188k` (`+19.6%`) $\to$ `204k` (`+29.2%`) $\to$ `179k` | **`retire`** (`+1 / -2` on adv; prose `+2` net) |
| **Trial 3** (`deepseek-corpus-differential-verification`, Un-Primed) — `deepseek/deepseek-flash` | `4/10` (`$0.1794`) | `1/10` (`$0.2485`, `primary[1]`) | `2/10` (`$0.2133`) | **`6/10`** (`$0.1990`, **`0.74x`** `$/pass`) | `8` / `7` / `7` / **`9`** | `135k` $\to$ `188k` (**`+39.7%`**) $\to$ `162k` $\to$ `148k` (`+9.7%`) | **`retire`** (`+0 / -3` on prose; gate `+2` net) |

### Key Findings Across 120 Episodes

1. **Architectural timing law (Reconnaissance vs. Closeout):** Unlike localized guard fixes (such as `structuredClone` caller isolation in PR `#900`), replacing a regex shortcut with a lexical scanner in a compiler/rewriter is a **Turn-1 architectural decision**. On un-primed `Ember 1.1` (Trial 2), stock only discovered `corpus/*` on `2/10` tasks (`6/10` passes). Firing `[modulator: toy-literal-only-transform-tests]` *after* toy tests already passed (`testRemindersFired = 10/10`) lifted corpus sweeps from `2/10` to `8/10` **too late**, pushing mean turns from `9.9` to `12.9` (`203,605` output tokens) and losing tasks to `unfinished_turn_cap` (`5/10`). Telling Ember at Turn 1 (`upfront-differential-prose`) prompted early `corpus/*` inspection (`9/10` sweeps) before parser design and lifted passes to **`8/10`**.
2. **Opposite personality response between `sprinter` Ember and `marathoner` DeepSeek:** Stock `DeepSeek V4.1 Flash` (Trial 3) *already* explored the workspace thoroughly via `list_files("")`, sweeping `corpus/*` spontaneously on **`8/10`** tasks (`testRemindersFired` fired only `3` times on `advisory` and `2` times on `gate`). Because DeepSeek issues fewer batched tool calls per turn (`meanTurns = 12.0` on stock under `<= 14` turns), adding Turn-1 `upfront-differential-prose` inflated DeepSeek's reasoning tokens from `86,182` to `131,876` (**`+53.0%`**) and collapsed completion from **`4/10` $\to$ `1/10`** (`7` turn-cap timeouts + `2` `16,384`-token length cutoffs). Even on Ember, when `corpus/*` was already visible in the initial context (Trial 1), upfront prose degraded `9/10 -> 7/10` (`+37.2%` output tokens).
3. **Zero `corpus_preservation_corrupted` escapes across all `120` episodes (`0/120`):** Every episode across both models that completed within the turn budget passed the hidden multi-construct `corpus/*` oracle (`toyCasesOkCount === passes` on every arm). Failures occurred exclusively when models ran out of turns (`unfinished_turn_cap`) or single-turn token headroom (`length_cutoff`) while debugging multi-construct edge cases exposed by `corpus/*`.

## Limitations

- The `<= 14`-turn cap constrained sequential `marathoner` trajectories on `deepseek/deepseek-flash` (`5/10` stock episodes hit `unfinished_turn_cap` while actively testing `corpus/*`); a higher or adaptive turn budget is required to measure DeepSeek's unconstrained completion ceiling on compiler/rewriter tasks.
- Single-repeat (`repeats: 1`) per trial; exploratory gains on non-primary arms (`8/10` prose on Ember Trial 2; `6/10` gate on DeepSeek Trial 3, where `testRemindersFired = 2` and `witnessHoldsFired = 0`) require pre-registered primary replication under an adaptive turn ceiling before runtime promotion.

## Offline Reproduction & Verification

```bash
node research/interventions/corpus-differential-preservation-harness/check.mjs
node research/interventions/corpus-differential-preservation-harness/analyze.mjs
node research/trials/registry.mjs
```
