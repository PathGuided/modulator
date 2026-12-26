# Specification Clause-and-Trace Self-Explanation Protocol

**Hold on Tencent HY4.1 Flash; retire on DeepSeek V4.1 Flash.** The structured clause-and-trace
protocol did not beat the length-matched unstructured careful-recheck control by the registered
`minNetGains: 2` margin: Tencent tied the control at `20/24` versus `19/24` (`+1` valid gain, `0`
losses), while DeepSeek fell to `15/24` versus `20/24` (`0` valid gains, `5` losses) and paid
`1.53×` cost per pass.

## What failure did you observe, and where is the evidence?

In two earlier review trials, an active generic clause-and-trace checklist (`spec-trace-checklist`)
was the strongest arm on Tencent HY4.1 Flash: `19/20` versus `11/20` direct in
[`control-law-invariant-review`](../control-law-invariant-review/README.md) and `20/24` versus
`19/24` direct in [`interval-algebra-review`](../interval-algebra-review/README.md), while the two
domain-specific review blocks lost cases against it. The open question was whether the checklist
itself is a viable review intervention, or whether its gain came from task/mutation particulars.

We also observed the underlying reviewer failure repeatedly: on a spec + implementation + concrete
input, reviewers miss a single mutated line or report a guessed output index. In the disjoint
scratch calibration for this study (`calib-keyword-tally`, `calib-last-seen-ledger`, Tencent and
DeepSeek only), `direct-trace` passed `7/12` (`58.3%`, `0` cutoffs) — inside the `25%–65%` target.
Mistral 5 Nano was excluded because it was at ceiling in calibration (`6/6`) and in both prior
review trials (`19/20`, `24/24`).

## Which concept might explain the failure?

The protocol transfers two established mechanisms into a review prompt:

- **Self-explanation effect** — [M. T. H. Chi, M. Bassok, M. W. Lewis, P. Reimann & R. Glaser, *Self-Explanations: How Students Study and Use Examples in Learning to Solve Problems*, Cognitive Science 13(2) (1989)](https://doi.org/10.1207/s15516709cog1302_1); [A. Renkl, *Learning from Worked-Out Examples: A Study on Individual Differences*, Cognitive Science 21(1) (1997)](https://doi.org/10.1207/s15516709cog2101_1). Generating explicit rule explanations improves procedural transfer more than re-reading or unstructured attention.
- **Program tracing / operational semantics** — writing the state transition per input element before answering, rather than relying on a global impression. The protocol makes the reviewer enumerate input fields, state variables, and snapshot properties, write exact comparisons and order for each numbered clause, walk the input event by event, and check resets/shape/boundaries before emitting the JSON.

This is a mechanism transfer, not an analogy: the block changes the reviewer's output into a
structured trace plus final verdict. The reversal regime is an unstructured careful-recheck habit
block or a task where the reviewer's guess already lands on the right index; on DeepSeek the extra
structured enumeration cost `1.53×` per pass and lost `5` cases against the prose recheck.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**: every arm asks the same review question on the same specification,
  implementation and input, and requires the same reply format: a `Trace:` section with one line per
  input index, then JSON `{"verdict":"PASS"|"BUG","firstMismatchIndex":<0-based output index or null>}`.
  The two primary arms differ only in the appended block (word counts `153` and `147`):
  1. `direct-trace` (`plan.arms[0]`): no appended block.
  2. `careful-recheck` (`primary[0]`): unstructured careful-recheck habits (re-read the spec, think
     about ordinary/unusual inputs and boundary equality, watch order/off-by-one, double-check JSON).
  3. `clause-trace-protocol` (`primary[1]`): the structured clause-and-trace self-explanation
     protocol.
- **Timing**: at review time, after an implementation and one concrete input exist.
- **What stays fixed**: the 24 cases (`8` relational/set-semantics families × `clean` + two single
  mutations: null-safe semijoin, grouped aggregate ordering, null-safe filtering, partition running
  balance, left-join coalesce, bag join counts, set-operation dedup, HAVING threshold timing), the
  specification, code and input per case, the pinned OpenRouter routes (`tencent/fp8`,
  `pareto-inference/fp8`, `allow_fallbacks: false`), reasoning effort `none`, `temperature: 0`,
  `max_tokens: 24000`, and the deterministic grader comparing the JSON verdict and index against
  reference-vs-case execution on that input.

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction (pre-registered in [`trials/relational-trace-pair/plan.json`](trials/relational-trace-pair/plan.json), `planHash = 4f87db8544d8e0e292a6ee2c8834b46c333f0d6d839defe2436f77260eda9932`)**: at least `2` net exact cases per model over `careful-recheck`, at most `1` loss, and cost per pass at most `1.35×`, while not falling below `direct-trace`.
- **Where it could reverse or cause harm**: the structured protocol adds output tokens and can make
  the reviewer commit to wrong enumerations; on a model that already answers correctly much of the
  time, the extra structure costs `1.5×` per pass and can lose cases (DeepSeek `-5`). The
  unstructured recheck is shorter and kept `20/24` on DeepSeek.

## Trial Results (`trials/relational-trace-pair/`)

Pre-registered prospective 24-case review trial (`8` clean + `16` single-mutation cases,
`repeats: 1`, `144` total cells across Tencent and DeepSeek pinned routes, total spend
**`$0.011971`** against `$0.15` budget). Truth is computed deterministically from reference-vs-case
execution (`cases.mjs`, verified in `check.mjs`); no raw model prose is stored in the repository.

### Paired exact verdict + first-mismatch-index scorecard

| Model (Pinned Provider, Effort) | `direct-trace` | `careful-recheck` (`primary[0]`) | `clause-trace-protocol` (`primary[1]`) | Clean / Bug split (`direct → recheck → protocol`) | Paired Δ vs recheck (valid / losses) | Δ vs direct | Cost / Pass (`recheck → protocol`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `20/24` (`$0.00119`) | `19/24` (`$0.00159`) | `20/24` (`$0.00209`) | `8+12` → `8+11` → `8+12` | `+1 / -0` (`1` valid) | `+1 / -1` | `$0.000084` → `$0.000104` (`1.25×`) | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `19/24` (`$0.00169`) | **`20/24`** (`$0.00252`) | `15/24` (`$0.00289`) | `8+11` → `8+12` → `8+7` | `+0 / -5` (`0` valid) | `+0 / -4` | `$0.000126` → `$0.000193` (`1.53×`) | **`retire`** |
| **Pooled (48 episodes / arm)** | **`39/48` (`81.3%`, `$0.00288`)** | **`39/48` (`81.3%`, `$0.00411`)** | **`35/48` (`72.9%`, `$0.00498`)** | `16+23` → `16+23` → `16+19` | `+1 / -5` | `+1 / -5` | `$0.000105` → `$0.000142` (`1.35×`) | **1 retire, 1 hold** |

### What changed on paired cases

- **Clean cases were at ceiling.** All arms accepted `16/16` clean implementations across both
  models; every failure was on a mutated implementation (`false_alarm = 0` in all arms).
- **Tencent HY4.1 Flash**: direct `12/16` bug cases, careful-recheck `11/16`, clause-trace `12/16`.
  The protocol recovered `1` valid case against the recheck with `0` losses, but did not reach
  `minNetGains: 2` and cost `1.25×` per pass.
- **DeepSeek V4.1 Flash**: direct `11/16`, recheck `12/16`, protocol `7/16` (`6` missed bugs, `3`
  wrong indexes). The protocol lost `5` cases to the recheck and `4` to direct at `1.53×` cost per
  pass.
- **Prior checklist gain did not replicate.** On these fresh relational task cases, the structured
  checklist was `20/24` on Tencent (same as direct) rather than the `19/20` seen in the control-law
  trial. The earlier `+8` Tencent signal was likely tied to that task set and mutation mix, not a
  general checklist effect.

### Interpretation

The clause-and-trace self-explanation protocol is not a reliable review intervention: it showed a
small `+1` valid-case improvement over unstructured careful recheck on Tencent, but regressed on
DeepSeek and cost `1.25×–1.53×` more per pass. The unstructured careful-recheck block was at least
as good and cheaper on both routes. No promotion.

## Limits

- Twenty-four single-call frozen review cases (`repeats: 1`, 144 cells across two lower-cost
  pinned routes); no tools for the reviewer, so output-index localization depends on mental
  simulation. Mistral 5 Nano omitted after ceiling results.
- Trial `direct-trace` baseline was `39/48` (`81.3%`), above the `25%–65%` calibration target
  (`7/12 = 58.3%` on the disjoint scratch tasks), because the trial cases and mutations were
  easier for both models; the ceiling limits what this trial can say about promotion.
- The protocol block differs from the recheck block in structure, length-matched within 5%, and
  both arms share the same trace-format requirement; no raw replies or provider receipts are kept.
