# Do Liskov Call-Site Subcontract Matrices beat matched hunk-by-hunk diff walkthroughs in multi-file PR review?

**No — the matched-length `ticket-diff-audit` active control outperformed `liskov-callsite-matrix` on all three non-ceiling routes (`retire` on `HY4.1 Flash`, `DeepSeek V4.1`, and `Mistral 5 Nano`; `hold` at `12/12` ceiling on `Ember 1.1`).** Across 144 prospective 4-file pull request review calls ($0.032763 total), comparing `liskov-callsite-matrix` against `direct` alone would have created a false positive (`6/12 → 10/12` on `HY4.1 Flash` and `8/12 → 10/12` on `DeepSeek V4.1`). The matched `<=250`-word `ticket-diff-audit` active control jumped `HY4.1 Flash` from **`6/12 → 12/12`** (−11.1% cost per pass vs `direct`) and `DeepSeek V4.1` from **`8/12 → 11/12`**, proving that the true bottleneck at `effort: none` is visible pre-verdict diff-integration workspace rather than a Liskov subtyping matrix. No model profile or runtime behavior changes follow from this trial.

## 1. Observed failure and evidence

Single-file specification review rarely captures how pull requests break production repositories: a diff in `src/core.js` satisfies every requirement of the feature ticket in isolation while weakening an implicit postcondition relied upon by an untouched caller in `src/worker.js`, `src/gateway.js`, or `src/audit.js` (for example, returning `null` instead of `undefined` when a caller relies on ES6 default destructuring `const { nextCursor = 'EOF' } = page`, returning a shared cached array mutated in-place by a worker bundle enricher, stringifying numeric `Map` keys via `Object.entries`, or omitting zero-activity tenants from a fleet capacity snapshot).

When zero-reasoning flash endpoints (`effort: none` on `HY4.1 Flash` and `DeepSeek V4.1`) must emit an immediate JSON verdict (`direct`, ~25 output tokens per call) across a feature ticket, a `-U6` unified diff on `src/core.js`, and three 3-to-4-function consumer modules (~300–360 lines total):

- In [`trials/multi-file-pr-subcontracts/observations.json`](trials/multi-file-pr-subcontracts/observations.json), **`HY4.1 Flash` (`direct`) falsely rejected 6/6 valid `-ok` refactors** (`6/12` overall: `6/6` true rejects on `-bug`, `0/6` accepts on `-ok`), and **`DeepSeek V4.1` (`direct`) falsely rejected 4/6 valid `-ok` refactors** (`8/12` overall).
- Even at `effort: minimal`, **`Mistral 5 Nano` (`direct`)** spun into an 8,192-token internal-reasoning cutoff (`mark = C`, `8,191` reasoning tokens) on `schema-migrator-ok`.

## 2. Mechanism: behavioral subtyping vs. visible scratchpad workspace

- **[Liskov & Wing (1994), "A Behavioral Notion of Subtyping," *ACM TOPLAS*, 16(6), 1811–1841](https://doi.org/10.1145/197320.197383)** and **[Meyer (1992), "Applying 'Design by Contract,'" *IEEE Computer*, 25(10), 40–51](https://doi.org/10.1109/2.161279)**: a module revision is safe for untouched callers only if its post-change postconditions are at least as strong as the pre-change postconditions projected onto every caller's actual consumption invariants. In [`check.mjs`](check.mjs), linking and executing all four files (`src/core.js`, `src/worker.js`, `src/gateway.js`, `src/audit.js`) together in `node:vm` proves this formal structure directly: every `-bug` PR satisfies its feature ticket and two healthy consumers while breaking uniquely its labeled `brokenConsumer`, whereas every `-ok` PR preserves all three consumers.
- **Analogy vs. empirical mechanism**: Translating Liskov subcontracting into an LLM prompt rubric (`liskov-callsite-matrix`) conflates two distinct effects—giving a zero-CoT model **visible completion tokens** before the JSON verdict versus forcing an **all-call-site subtyping hazard matrix**. Pairing `liskov-callsite-matrix` against a matched `<=250`-word `ticket-diff-audit` active control isolates whether the subtyping matrix adds signal beyond structured hunk-by-hunk diff reading. The data show it does not: visible hunk-integration workspace explains 100% of the gain over `direct`, while the subtyping hazard matrix introduces regressions.

## 3. What changes for the agent, and what stays fixed

Across all three single-call arms, the reviewer receives the identical repository payload (feature ticket without numbered `C1..C6` hint labels, `-U6` unified diff on `src/core.js`, and untouched `src/worker.js`, `src/gateway.js`, and `src/audit.js`) and must conclude with `{"verdict": "accept"|"reject", "brokenConsumer": "worker.js"|"gateway.js"|"audit.js"|null}`:

1. **`direct`**: Requests only the fenced JSON verdict block.
2. **`ticket-diff-audit` (primary active control)**: Requests a concise (`<=250`-word) **Ticket-vs-Diff Hunk Audit** verifying each unified diff hunk line-by-line against the ticket requirements and noting repository impact before the final fenced JSON verdict.
3. **`liskov-callsite-matrix` (treatment)**: Requests a concise (`<=250`-word) **Liskov Call-Site Subcontract Matrix** enumerating every external call site across `worker.js`, `gateway.js`, and `audit.js` (including 2-hop local helpers), comparing each caller's pre-PR postcondition expectation (`undefined`-vs-`null` defaults, `Map` key types, tie-break ordering, zero-usage row inclusion, reference aliasing, gross-vs-net accounting) against post-PR diff behavior (`PRESERVED` vs `BROKEN`) before the final fenced JSON verdict.

Pinned OpenRouter providers (`meta`, `tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`), `allow_fallbacks: false`, minimum supported reasoning effort (`minimal` for Meta and Mistral, `none` for Tencent and DeepSeek), temperature (`0.2`), and `max_tokens` (`8192`) remain fixed across all arms.

## 4. Predictions, observed harms, and paired results

The [frozen plan](trials/multi-file-pr-subcontracts/plan.json) (`planHash` `f54db8594a9591885664ab6942872df5cda9b6becd89537d749568803564abb2`) registered per-model advancement criteria comparing `liskov-callsite-matrix` against `ticket-diff-audit` (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 0`, `maxCostPerPassRatio: 1.35`, plus non-inferiority vs `direct`) across 12 tasks (`ledger-cursor`, `artifact-cache`, `rate-federation`, `circuit-router`, `schema-migrator`, `escrow-split`, balanced `2` `worker.js`, `2` `gateway.js`, `2` `audit.js` bugs and `6` valid `-ok` refactors).

Two concrete harms emerged under `liskov-callsite-matrix`:
- **Call-site budget dilution (`HY4.1 Flash`, `effort: none`)**: Partitioning a 250-word budget across ~10 external call sites diluted line-level diff verification, causing two false approvals (`escrow-split-bug` and `schema-migrator-bug`) that `ticket-diff-audit` caught (`12/12 → 10/12`).
- **Hazard-checklist priming & reasoning inflation (`DeepSeek V4.1` and `Mistral 5 Nano`)**: Explicitly naming subtle JS subtyping hazards (`Map` key types, tie-break ordering, accounting identities) primed false rejections on valid `-ok` refactors (`escrow-split-ok` on `DeepSeek V4.1`; `circuit-router-ok` and `schema-migrator-ok` on `Mistral 5 Nano`) and more than doubled `Mistral 5 Nano`'s reasoning tokens (`12,543 → 27,662`, `1.85×` cost per pass).

| Model (pinned provider) | `direct` passes (`-bug` / `-ok`) | `ticket-diff-audit` passes (`-bug` / `-ok`) | `liskov-callsite-matrix` passes (`-bug` / `-ok`) | `liskov` vs `ticket-diff` (`+G / -L`) | `liskov` false A / false R / wrong C | Cost / pass (`ticket-diff` → `liskov`) | Ratio vs `ticket-diff` | Verdict |
| --- | :---: | :---: | :---: | :---: | :---: | --- | ---: | :---: |
| Ember 1.1 (`meta`) | 12/12 (6/6) | 12/12 (6/6) | 12/12 (6/6) | +0 / −0 | 0 / 0 / 0 | $0.000332 → $0.000426 | 1.28× | `hold` |
| HY4.1 Flash (`tencent/fp8`) | 6/12 (6/0) | **12/12 (6/6)** | 10/12 (4/6) | +0 / −2 | 2 / 0 / 0 | $0.000148 → $0.000239 | 1.62× | `retire` |
| DeepSeek V4.1 (`pareto-inference/fp8`) | 8/12 (6/2) | **11/12 (5/6)** | 10/12 (5/5) | +0 / −1 | 1 / 1 / 0 | $0.000190 → $0.000249 | 1.32× | `retire` |
| Mistral 5 Nano (`mistral/contributor`) | 11/12 (6/5, 1C) | **11/12 (6/5)** | 10/12 (6/4) | +0 / −1 | 0 / 2 / 0 | $0.000278 → $0.000514 | 1.85× | `retire` |

Total charges across all 48 calls per arm were **$0.006727** (`direct`, 35/48 passes, 1 cutoff), **$0.010900** (`ticket-diff-audit`, **46/48 passes**, 0 cutoffs), and **$0.015136** (`liskov-callsite-matrix`, 42/48 passes, 0 cutoffs). Zero invalid replies (`I`) occurred across all 144 calls, and every true bug rejection across all three arms identified the exact broken consumer file (`0` `wrong_consumer` errors).

### Why each route landed on its verdict

- **`meta/muse-ember-1.1` (`hold`)**: Reached `12/12` across all three arms (`direct` was cheapest at `$0.000204/pass`); held at ceiling (`0` net gains).
- **`tencent/hy4.1-flash` (`retire`)**: While `liskov-callsite-matrix` beat `direct` by `+4` net passes (`+6/-2`), `ticket-diff-audit` achieved a perfect `12/12` (`+6/0` over `direct`) at `$0.000148/pass`. Against `ticket-diff-audit`, `liskov-callsite-matrix` lost `2` tasks (`0` gains, `2` losses) at `1.62×` cost per pass.
- **`deepseek/deepseek-v4.1-flash-1214` (`retire`)**: `ticket-diff-audit` improved accuracy from `8/12 → 11/12` (eliminating all 4 `direct` false rejections while missing only `circuit-router-bug`); `liskov-callsite-matrix` also missed `circuit-router-bug` and added a false rejection on `escrow-split-ok` (`11/12 → 10/12`).
- **`mistralai/mistral-5-nano` (`retire`)**: `ticket-diff-audit` cured `direct`'s 8,192-token cutoff on `schema-migrator-ok` (converting `C → F` at 1,255 tokens, keeping `11/12`), whereas `liskov-callsite-matrix` added a second false rejection on `circuit-router-ok` (`11/12 → 10/12`) at `1.85×` cost per pass.

## 5. Limitations and offline reproduction

Repositories were 4-file ES modules (~280–360 lines total) with all three untouched consumer modules supplied directly in prompt context, evaluated at minimum endpoint reasoning effort (`none` on Tencent/DeepSeek, `minimal` on Meta/Mistral) and `repeats: 1`. In larger repositories where callers are not pre-loaded in context, deterministic reference discovery (`find-references` / import-graph slicing) remains a distinct retrieval question separate from prompt-level Liskov hazard tables.

Run these offline checks from the repository root:

```sh
node research/interventions/callsite-subcontract-audit/check.mjs
node research/interventions/callsite-subcontract-audit/analyze.mjs
node research/trials/registry.mjs
```
