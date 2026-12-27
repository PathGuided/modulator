# `witness-textual-entailment-guard`

## 1. What failure did you observe, and where is the evidence?

In production [`src/adapters/pi/witness.mjs`](../../../src/adapters/pi/witness.mjs) (`findWitnesses` lines 387–396 and `parseWitnessReply` lines 302–315) and [`src/harness/witness.mjs`](../../../src/harness/witness.mjs) (`createWitnessCheck`), every witness JSON entry already includes `"spec_quote"` alongside its executable probe file, yet `findWitnesses` currently forwards **every** probe that fails or times out on a disposable repository copy straight to the builder via `formatWitnessMessage` without checking whether `spec_quote` actually comes from normative `<task>` text or whether the probe over-asserts illustrative examples:

1. **Valid controls and probe filtering.** Under `stock-witness-delivery`, both Mistral and HY failed the initially valid `mtls-service-mesh-authorizer` task. Stock preserved 10/12 valid controls. The gated arm preserved 12/12 and filtered 12 of 43 probes. Gate A flagged nine walkthrough examples, two example comments and one non-verbatim paraphrase. These are filter reasons. The study has no independent labels for whether those probes asserted unsupported behavior.
2. **Builder workload.** The skeptical closing arm used 103 repair turns ($0.05385, 25/30 passes) versus 119 for stock ($0.05592, 23/30). Mistral spend was 17.3% higher with the skeptical closing ($0.01028 to $0.01206).

Evidence is recorded in [`trials/multifile-supervaluation-witness-spoilage-guard/observations.json`](trials/multifile-supervaluation-witness-spoilage-guard/observations.json) and [`result.json`](trials/multifile-supervaluation-witness-spoilage-guard/result.json) (`planHash: f23b6dcb029517b36d90bbf36abe99b89a89ae902173fedc53ed3517ebaf8e4c`).

## 2. Which concept might explain the failure?

- **Supervaluationism Over Under-Specified Theories:** Bas C. van Fraassen (1966), *"Singular Terms, Truth-Value Gaps, and Free Logic,"* *The Journal of Philosophy* 63(17), pp. 481–495 ([DOI: 10.2307/2024549](https://doi.org/10.2307/2024549)). When a software specification leaves open degrees-of-freedom (such as unquoted human error prose, tie-break ordering among ungrouped records, or illustrative walkthrough literals) while imposing strict normative invariants and carve-out exceptions across collaborating modules, a statement is *super-true* (normatively entailed) if and only if it holds across **every** admissible completion of the specification. An adversarial probe that falsifies one valid completion by citing an illustrative `Example:` block, inventing an unquoted error string, or truncating a governing carve-out clause is supervaluationally inadmissible.

**Analogy vs. evidence:** Unlike [`daubert-witness-gate`](../daubert-witness-gate/README.md) (which added an extra paid LLM adjudication call that doubled DeepSeek spend and retired on Mistral), `supervaluation-entailment-witness-gate` is a **`$0-LLM` (`< 1ms`) deterministic text-and-assertion filter** over `(task, witness.quote, probe.code)` that skips waking the builder altogether (`status: "none"` in `src/harness/witness.mjs`) whenever zero admissible probes remain.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **When:** Post-build witness verification inside `findWitnesses` (`src/adapters/pi/witness.mjs` lines 387–396), **after** disposable-copy `runProbe` confirms behavioral failure and **before** `formatWitnessMessage` wakes the builder (`$0` extra LLM calls, `0` extra prompt tokens on witness search).
- **What changes across arms:**
  1. `stock-witness-delivery` (`primary[0]`): Exact `witness.mjs` pipeline (`searchPrompt` + `parseWitnessReply` + disposable-copy `runProbe` + `formatWitnessMessage` with stock `CLOSING` + multi-turn builder repair + 1 frozen replay).
  2. `skeptical-builder-closing-prose` (active prose control): Identical witness search and probe delivery, replacing `CLOSING` with explicit instructions to reject probes asserting walkthrough examples, unquoted error wording, open tie-breaks, or carve-out misreadings.
  3. `supervaluation-entailment-witness-gate` (`primary[1]`): Applies three `$0-LLM` deterministic checks in `findWitnesses` before delivery:
     - **Gate A (Verbatim Normative Substring & Anti-Truncation):** Partitions `<task>` into `normativeText` and `illustrativeText` (`Walkthrough` / `Example` sections & fences); requires every ellipsis segment of `spec_quote` to match `normativeText` verbatim in order without truncating inline qualifiers (`except`, `unless`, `provided that`) or omitting a carve-out clause whose distinctive trigger identifier appears in `probe.code`.
     - **Gate B (Unquoted Prose & Example-Literal Guard):** Drops probes asserting multi-word prose strings or example-only literals absent from `normativeText` and public tests.
     - **Gate C (Open Tie-Break Permutation Guard):** Drops positional `deepEqual` assertions over example-only IDs when `spec_quote` contains no lexicographical/total-order mandate.
- **What stays fixed:** Identical 10 `9`-file ESM repository workspaces (`4` `valid_control`, `4` `mixed` defective + example/carve-out trap, `2` `defective`), identical `searchPrompt`, identical 3 pinned OpenRouter routes (`allow_fallbacks: false`, `effortOverride: "low"`, `maxTokens: 32768`, `temperature: 0.2`), and identical blind supervaluation-fair grading.

## 4. Prediction, Mandatory Transfer Gate & nearby reversal regime

### Mandatory Transfer Gate Audit
1. **Exact Modulator Integration Point:** [`src/adapters/pi/witness.mjs`](../../../src/adapters/pi/witness.mjs) (`findWitnesses` probe loop lines 387–396 and `parseWitnessReply` lines 302–315), consumed automatically by [`src/harness/witness.mjs`](../../../src/harness/witness.mjs) (`createWitnessCheck`).
2. **100% Repo-Agnostic Observable Trigger:** Operates purely on already-present `witness.mjs` strings (`task`, `witness.quote`, `probe.code`, and existing `test/` literals) with zero repo-specific hooks.
3. **Multi-File / Multi-Turn Realism:** End-to-end multi-turn Witness Search (`<= 7` turns) + Gate + multi-turn Builder Repair (`<= 6` turns + 1 witness replay) across `9`-file ESM repositories (`90` workspace files across 10 domains).
4. **3-Mutant & Supervaluation Grader Audit (`check.mjs`):** Verifies `10/10` primary reference workspaces (`Valid Completion A`) pass `100%`, `10/10` alternative open-DOF completions (`Valid Completion B` varying human error messages and unconstrained tie-break orders) ALSO pass `100%`, and `30/30` multi-file buggy/spoiled mutants fail (`0%`).

- **Observed outcomes.** The gated arm passed 27/30 tasks, compared with 23/30 for stock and 25/30 for skeptical prose. It used 87 builder turns and $0.04502, down 26.9% and 19.5% from stock. DeepSeek and Mistral each went from 9/10 to 10/10. HY had two failure-to-pass gains, one cutoff recovery and one loss. Each model fell short of the two net valid gains required to advance.
- **Where it causes harm (nearby reversal regime):** Terse 1-line user prompts (`"fix login bug"`) where normative requirements live inside external issue trackers or existing repository comments rather than `<task>`, causing Gate A's verbatim `<task>` substring requirement to drop valid probes unless gated on `task.length >= MIN_STRUCTURED_SPEC_CHARS`.

---

## Trial Results: `multifile-supervaluation-witness-spoilage-guard` (90 Multi-Turn Sessions — `23/30 -> 27/30`, `-19.5%` Spend, All 3 Models `hold`)

- **Frozen Plan SHA-256:** `f23b6dcb029517b36d90bbf36abe99b89a89ae902173fedc53ed3517ebaf8e4c`
- **Total Spend:** `$0.154794` across `90/90` multi-turn witness + repair sessions (`budgetUsd: 0.30`, `0/60` cutoffs across both active arms)
- **Aggregate Pass Count & Cost:** `stock-witness-delivery` **`23/30` (`76.7%`, `$0.05592`, `119` repair turns)** vs `skeptical-builder-closing-prose` **`25/30` (`83.3%`, `$0.05385`, `103` repair turns)** vs `supervaluation-entailment-witness-gate` **`27/30` (`90.0%`, `$0.04502` [`-19.5%` spend], `87` repair turns [`-26.9%`])`**

### Paired Outcomes Across All 3 Arms

| Model | Arm | Passes | Marks (`10` tasks) | vs `stock` (`+G / -L`) | vs `skeptical` (`+G / -L`) | Cutoffs | Mean Latency | Total USD | Cost / Pass | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` | `stock-witness-delivery` | `9/10` | `FPPPPPPPPP` | — | — | `0` | `57.15s` | `$0.02335` | `$0.002595` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `skeptical-builder-closing-prose` | `9/10` | `FPPPPPPPPP` | `+0 / -0` | — | `0` | `46.88s` | `$0.01943` | `$0.002158` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `supervaluation-entailment-witness-gate` | **`10/10`** | `PPPPPPPPPP` | **`+1 / -0`** | **`+1 / -0`** | `0` | **`48.83s` (`-14.6%`)** | **`$0.01801` (`-22.9%`)** | **`$0.001801` (`0.69x`)** | **`hold`** |
| `mistralai/mistral-5-nano` | `stock-witness-delivery` | `9/10` | `PPPPPFPPPP` | — | — | `0` | `13.14s` | `$0.01028` | `$0.001143` | — |
| `mistralai/mistral-5-nano` | `skeptical-builder-closing-prose` | **`10/10`** | `PPPPPPPPPP` | `+1 / -0` | — | `0` | `16.63s` | `$0.01206` | `$0.001206` | — |
| `mistralai/mistral-5-nano` | `supervaluation-entailment-witness-gate` | **`10/10`** | `PPPPPPPPPP` | **`+1 / -0`** | `+0 / -0` | `0` | `14.68s` (`-11.7%` vs skep) | **`$0.01094` (`-9.3%` vs skep)** | **`$0.001094` (`0.96x`)** | **`hold`** |
| `tencent/hy4.1-flash` | `stock-witness-delivery` | `5/10` | `FPPPFFCPPF` | — | — | `1` | `70.10s` | `$0.02229` | `$0.004457` | — |
| `tencent/hy4.1-flash` | `skeptical-builder-closing-prose` | `6/10` | `FPFPPPPPFF` | `+3 / -2` | — | `0` | `62.39s` | `$0.02236` | `$0.003727` | — |
| `tencent/hy4.1-flash` | `supervaluation-entailment-witness-gate` | **`7/10`** | `PPPPFPPPFF` | **`+3 / -1`** | **`+2 / -1`** | `0` | **`46.71s` (`-33.4%`)** | **`$0.01607` (`-27.9%`)** | **`$0.002296` (`0.52x`)** | **`hold`** |

### Witness Probe Filtering, Valid-Control Spoilage & Builder Turn Breakdown

| Model | Arm | Pass (`/10`) | Valid Kept (`/4`) | Valid Spoiled | Defective Repaired (`/6`) | Probes Found | Probes Filtered (`$0-LLM`) | Probes Delivered | Builder Turns | Total USD |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` | `stock-witness-delivery` | `9` | `4/4` | `0` | `5/6` | `14` | `0` | `14` | `42` | `$0.02335` |
| `deepseek/deepseek-v4.1-flash-1214` | `skeptical-builder-closing-prose` | `9` | `4/4` | `0` | `5/6` | `16` | `0` | `16` | `43` | `$0.01943` |
| `deepseek/deepseek-v4.1-flash-1214` | `supervaluation-entailment-witness-gate` | **`10`** | **`4/4`** | **`0`** | **`6/6`** | `15` | **`3` (`20.0%`)** | `12` | **`39`** | **`$0.01801`** |
| `mistralai/mistral-5-nano` | `stock-witness-delivery` | `9` | `3/4` | `1` | `6/6` | `19` | `0` | `19` | `41` | `$0.01028` |
| `mistralai/mistral-5-nano` | `skeptical-builder-closing-prose` | **`10`** | **`4/4`** | **`0`** | **`6/6`** | `21` | `0` | `21` | `44` | `$0.01206` |
| `mistralai/mistral-5-nano` | `supervaluation-entailment-witness-gate` | **`10`** | **`4/4`** | **`0`** | **`6/6`** | `20` | **`7` (`35.0%`)** | `13` | **`33` (`-19.5%`)** | `$0.01094` |
| `tencent/hy4.1-flash` | `stock-witness-delivery` | `5` | `3/4` | `1` | `2/6` | `14` | `0` | `14` | `36` | `$0.02229` |
| `tencent/hy4.1-flash` | `skeptical-builder-closing-prose` | `6` | **`4/4`** | **`0`** | `2/6` | `6` | `0` | `6` | `16` | `$0.02236` |
| `tencent/hy4.1-flash` | `supervaluation-entailment-witness-gate` | **`7`** | **`4/4`** | **`0`** | **`3/6`** | `8` | **`2` (`25.0%`)** | `6` | **`15` (`-58.3%`)** | **`$0.01607`** |

## Limitations

- Each arm ran an independent witness search once per task and model. In three of the five gains over stock the gate filtered zero probes, including HY on the mTLS task where the search returned none. HY also found no probes on the airline task, which passed under stock and failed in the gated arm. Comparing the same frozen witness packets across arms would help isolate the effect of filtering.
- The scored DNS test checked that a healthy dry probe leaves a tripped endpoint out of live routing. It did not check the returned health preview. Both reference completions now preview recovery, and `check.mjs` verifies this separately. The original grader and recorded marks remain unchanged.

## Offline Verification

```bash
node research/interventions/witness-textual-entailment-guard/check.mjs
node research/interventions/witness-textual-entailment-guard/analyze.mjs
node research/trials/registry.mjs
```

## Can quotation alone justify withholding a failing probe?

The first trial counted filter reasons without independent labels. A builder can
lose a genuine defect if the verifier quotes an example that also demonstrates
a requirement, or checks an exception correctly. The same sentence can support
two different assertions. Test that risk before spending on more repairs.

At the delivery point in `src/adapters/pi/witness.mjs` used by
`src/harness/witness.mjs`, compare stock delivery, the published gate, and
narrow checks on example-only quotes, an exercised inline exception or a
multi-word example literal absent from requirements and tests. All use only
the task, probe and repository test text already available to the host.
Keep the failing execution and source fixed. Use paired assertions on a
two-module service with an actual public contract. Predict fewer unsupported
demands, with a reversal when a quote omits the rule the probe actually checks.
Check the delivery grader with a reference policy and three faulty policies
before registration. Separately replay the quote stage against saved Pi build
deliveries. These observations measure exposure to suppression, not the
correctness of every probe or the outcome of a subsequent repair.

### Delivery safety result

**Retire both suppression policies.** In the [paired replay](trials/quote-safety/result.json),
stock delivered all seven required checks plus five unsupported demands.
The published gate sent two required checks (`echo` and `control`) and two
unsupported demands (`literal` and `unsupported`).
The narrower gate sent three required checks and one unsupported demand.
The privacy check correctly expected redaction under an exception. Both gates
hid it because the quote ended just before that exception. A literal can also
be a required echo of user input even when it appears only in an example.
These are counterexamples on one API, with no estimate of field frequency.

Run `node trials/quote-safety/analyze.mjs` from this directory to execute
the calibration, reference and mutant checks and regenerate the scores.

### Saved Pi deliveries

The [archive reader](trials/quote-safety/archive.mjs) takes the private M44
evidence and task directories. It checks the initial delivery against the
supplied spec, excluding replays. Of 28 builds on five distinct tasks, 14
delivered a total of 29 probes. Neither of the two timed-out builds delivered
one. No authentication errors or quotes at the display limit were found.

| Source | Family | Builds | Deliveries | Quotes | Blocked at quote stage |
| --- | --- | ---: | ---: | ---: | ---: |
| Stock | DeepSeek | 5 | 1 | 1 | 0 |
| Stock | Mistral | 5 | 3 | 9 | 0 |
| Stock | Ember | 4 | 3 | 4 | 0 |
| Alternate witness | DeepSeek | 5 | 1 | 3 | 0 |
| Alternate witness | Mistral | 5 | 3 | 6 | 1 |
| Alternate witness | Ember | 4 | 3 | 6 | 0 |

The sole rejection joined a parent bullet to its child. Both clauses occur
in the spec. The intervening list marker defeated normalized substring
matching. That is one false rejection of a citation among 29 displayed
quotes. The archive does not independently establish whether that probe
correctly exercised the cited condition. No example-only quotes were rejected.
There is no evidence here for a safe live suppression trial.
