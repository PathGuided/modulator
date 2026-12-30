# Pairwise Feature Co-Occurrence Gap Seeding (Study B)

Pure-research, strictly blinded, language-agnostic neuro-symbolic study testing whether a `$0`-LLM **pairwise feature co-occurrence matrix** (`tests(A) ≠ ∅`, `tests(B) ≠ ∅`, `tests(A) ∩ tests(B) = ∅`) catches Conan/Django-style cross-module interaction bugs without triggering blind finish-hold overhead.

## Mechanism

- **Language-agnostic `$0` detector ([prototype/interaction-matrix.mjs](prototype/interaction-matrix.mjs)):**
  1. Extracts active feature/option identifiers from `src/core/` & `src/services/` option destructuring and `opts.<key>` accesses, `git diff -U3 HEAD -- src/`, and backticked identifiers in `SPEC.md` (zero V8 / Node-loader hooks; works across JS/TS, Python, Go, Rust, Elixir).
  2. Splits every test file into per-test blocks (`test(...)` / `it(...)` / `def test_...` / `func Test...`).
  3. Emits every pair `(A, B)` where both `A` and `B` are individually tested (`tests(A) ≠ ∅`, `tests(B) ≠ ∅`) yet **never exercised together in any single test** (`tests(A) ∩ tests(B) = ∅`).
- **One-shot `agent_before_settle` hold:** When `untestedPairs` (or `untestedIndividual`) is non-empty, refuses finish once and names the exact untested pairs (`excludeDeleted × limit`, `tenantId × varyHeaders`, `variables × escapeHtml`, `retries × maxFailures`, `couponCents × taxRate`). Stays completely silent when all pairs are already covered.

## Calibration & Offline Audit

- Strict offline check (`node research/interventions/pairwise-interaction-gap-seeding/check.mjs`):
  - Enforces neutral `ws-` temp workspaces and checks git history/prompts for any leaked task IDs, arm names, or `fail`/`clean`/`bug`/`trap` strings.
  - Verifies all 8 12-file brownfield repositories (`pigs-01`..`pigs-06` interaction traps, `pigs-07`..`pigs-08` exhaustive-oracle clean controls).
  - Confirms naive single-feature patches pass `node --test` yet fail the hidden pairwise interaction oracle while `$0` `computePairwiseCooccurrence()` flags `>= 1` untested pair on `6/6` traps.
- Calibrated 4-task stock pilot (`pigs-01`, `pigs-02`, `pigs-04`, `pigs-05`): **`4/8` (`50%`, `$0.01985`)** — `2/4` on `meta/muse-ember-1.1`, `2/4` on `deepseek/deepseek-flash` (within the `<= 60%` target).

## Blinded Paired Trial Results (48 episodes, `$0.13956`)

Plan: [plan.json](trials/brownfield-blinded-pairwise-gaps/plan.json) · Observations: [observations.json](trials/brownfield-blinded-pairwise-gaps/observations.json) · Result: [result.json](trials/brownfield-blinded-pairwise-gaps/result.json)

| Model | Arm | Pass | Marks (`pigs-01..08`) | Untested Pairs Left | Holds | Spend | $/Pass vs Stock | Verdict |
|---|---|---:|---|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-build` | 4/8 | `FFPPFFPP` | 16 | 0 | `$0.01095` | 1.00x | baseline |
| `meta/muse-ember-1.1` | `prose-interaction-reminder` | 5/8 | `PCPCCPPP` | 4 | 7 | `$0.01944` | 1.42x | loses on cost + 3 caps (`C`) |
| `meta/muse-ember-1.1` | **`cooccurrence-gap-hold`** | **6/8** | `PFPPCPPP` | **6** | **4** | **`$0.01488`** | **`0.91x`** | **`advance`** |
| `deepseek/deepseek-flash` | `stock-build` | 7/8 | `PFPPPPPP` | 6 | 0 | `$0.02506` | 1.00x | baseline |
| `deepseek/deepseek-flash` | `prose-interaction-reminder` | 8/8 | `PPPPPPPP` | 0 | 8 | `$0.03468` | 1.21x | — |
| `deepseek/deepseek-flash` | `cooccurrence-gap-hold` | 7/8 | `PFPPPPPP` | 0 | 6 | `$0.03455` | 1.38x | `hold` |

## Key Findings & Prototype Limit Discovered

1. **Why `cooccurrence-gap-hold` beat blind prose on Ember (`6/8` at `0.91x` $/pass vs `5/8` at `1.42x`):**
   - Firing a generic prose hold unconditionally (`prose-interaction-reminder`) burned 7 holds, pushed Ember over the 12-turn cap (`C`) on 3 tasks (`pigs-02`, `pigs-04`, `pigs-05` — regressing `pigs-04`), and raised spend `+78%`.
   - `cooccurrence-gap-hold` stayed silent when pairs were already tested (`4` holds instead of `7`), recovered `pigs-01` (`excludeDeleted × limit`) and `pigs-06` (`couponCents × taxRate`) with **zero regressions**, and improved cost-per-pass (`0.91x`).
2. **Real parser edge case exposed on `pigs-02` (both models):**
   - On `pigs-02`, `resolveProfile(base, { envDefaults = {}, cliOverrides = {}, conditionalRules = [] })` contained nested braces `{}` in default values. The prototype regex `\{\s*([a-z]...=[^{}]+)\}` stopped at the first `}` after `envDefaults = {}`, omitting `conditionalRules` from the extracted feature set (`holds=0`, `pairs=0->0` on both Ember and DeepSeek).
   - **Production takeaway:** Any production promotion of this detector should replace the non-nested destructuring regex with a balanced-brace / tree-sitter parameter parser (and pair it with repeated-call / post-error lifecycle gap checks for DeepSeek).

## Reproducing

```bash
node research/interventions/pairwise-interaction-gap-seeding/check.mjs
TRIAL_CONCURRENCY=4 node research/interventions/pairwise-interaction-gap-seeding/runner.mjs
node research/interventions/pairwise-interaction-gap-seeding/analyze.mjs
```
