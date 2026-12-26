# Compile multi-clause prose into a disjoint-complete condition table before coding

In the [deviation guide-words trials](../deviation-guide-words/README.md), 33 of 51 rejected builds failed a single hidden check, and the residual defects that neither plain requirement review nor HAZOP guide words repaired sat where two rules of the specification met. When prose specifications state normal behavior, exemptions, emergency overrides, and audit/conservation invariants in separate thematic paragraphs, affordable coding models tend to emit sequential `if (...) return ...` chains in paragraph order—silently misordering simultaneous overrides or skipping cross-cutting state updates on rejected transitions.

Aerospace requirements engineers encountered the same failure mode on the Naval Research Laboratory A-7E operational flight program ([Heninger, IEEE TSE 1980](https://doi.org/10.1109/TSE.1980.230472); [Parnas, Asmis & Madey, Science of Computer Programming 1991](https://doi.org/10.1016/0167-6423(91)90005-I)). Software Cost Reduction (SCR) replaces prose conditionals with Condition-Action Tables governed by two formal obligations: **disjointness** ($C_i \land C_j = \text{false}$ for $i \neq j$, forcing explicit override resolution whenever two clauses overlap) and **completeness** ($\bigvee_i C_i = \text{true}$, leaving no state combination unspecified). In safety-critical engineering, human analysts author and verify SCR tables offline; asking a language model to compile prose into a disjoint-complete table inside its own completion before writing code is an analogy rather than established evidence.

Before synthesizing a stateful JavaScript transition reducer from a multi-clause specification, the `parnas-table` arm instructs the model to partition overlapping clauses into mutually exclusive rows with an explicit precedence winner and full state-field update vector per row (under 350 words), then emit the fenced JavaScript implementation. A length-matched active planning control (`prose-checklist`, primary baseline) writes a numbered requirement-by-requirement checklist under 350 words before emitting code, and a `direct` baseline emits code immediately. The specifications, model routes, token cap (`24000`), and deterministic `node:vm` oracle graders stay fixed across all arms.

We predict `parnas-table` will outperform `prose-checklist` on 2-way and 3-way rule-collision sequences while preserving 1-way accuracy. Potential harms include state-space explosion on high-arity specifications (truncating or oversimplifying rows to fit the 350-word table budget), reasoning-token inflation on endpoints with mandatory thinking, and paying extra output tokens when the prose order already mirrors execution precedence.

## Results

We ran two prospective paired trials totaling **264 pinned OpenRouter calls ($0.144008)**. Each trial compares the three arms on the same tasks. The second trial changed both the tasks and clause order, so their separate effects on baseline accuracy remain unknown.

1. **Top-down guard-first prose (`scr-condition-tables`, 144 calls, $0.065894, 0 cutoffs):** When specifications already list high-priority terminal/fault latches in the opening paragraphs and normal defaults last ([cases.mjs](cases.mjs)), `direct` synthesis passed **46/48 (95.8%)**, and no model gained two passes over the checklist (**hold** across all four models).
2. **Happy-path-first prose (`inverted-clause-precedence`, 120 calls, $0.078114, 1 cutoff):** When fresh specifications present normal operations first, cross-cutting counters second, and top-priority emergency latches in the final paragraphs ([cases-inverted.mjs](cases-inverted.mjs)), `direct` accuracy was **42.5% (17/40)**. On these inverted specifications, **DeepSeek V4.1 Flash 1214 advanced** (`4/10` `direct` → `4/10` `prose-checklist` → **`6/10` `parnas-table`**, **−19.2% cost per pass** vs `prose-checklist`), whereas **Muse Ember 1.1, HY4.1 Flash, and Mistral 5 Nano retired `parnas-table`** in favor of `prose-checklist` or `direct`.

### Trial 1: Guard-first specifications ([`scr-condition-tables`](trials/scr-condition-tables/result.json))

| Route | `direct` | `prose-checklist` (control) | `parnas-table` | Paired gains / losses vs control | 2-way+ collision vectors (`control` → `table`) | Cost / pass (`control` → `table`) | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Muse Ember 1.1 | 12/12 ($0.0052) | 12/12 ($0.0074) | 12/12 ($0.0079) | +0 / −0 | 1715/1715 → 1715/1715 | $0.00062 → $0.00066 (+6.6%) | **hold** |
| HY4.1 Flash | 11/12 ($0.0018) | 11/12 ($0.0027) | 11/12 ($0.0035) | +0 / −0 | 1633/1715 → 1633/1715 | $0.00024 → $0.00031 (+28.8%) | **hold** |
| DeepSeek V4.1 Flash 1214 | 11/12 ($0.0027) | 10/12 ($0.0045) | 11/12 ($0.0052) | +1 / −0 | 1571/1715 → 1679/1715 | $0.00045 → $0.00047 (+4.4%) | **hold** |
| Mistral 5 Nano | 12/12 ($0.0037) | 12/12 ($0.0062) | 12/12 ($0.0151) | +0 / −0 | 1715/1715 → 1715/1715 | $0.00052 → $0.00126 (+144.7%) | **hold** |

In [Trial 1](trials/scr-condition-tables/plan.json), 11 tasks passed on every route in the direct arm. Only HY4.1 Flash and DeepSeek missed `clearing-margin-gate`. On DeepSeek, the checklist also missed `warehouse-agv-zone`, which the table recovered. Collision passes rose from 1,571/1,715 with the checklist to 1,679/1,715 with the table.

### Trial 2: Happy-path-first specifications ([`inverted-clause-precedence`](trials/inverted-clause-precedence/result.json))

| Route | `direct` | `prose-checklist` (control) | `parnas-table` | Paired gains / losses vs control | 1-way vectors (`control` → `table`) | 2-way+ collision vectors (`control` → `table`) | Cost / pass (`control` → `table`) | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Muse Ember 1.1 | 4/10 ($0.0064) | 5/10 ($0.0078) | 4/10 ($0.0083) | +0 / −1 | 25/26 → 25/26 | 1385/1400 → 1326/1400 | $0.00156 → $0.00209 (+33.6%) | **retire** |
| HY4.1 Flash | 3/10 ($0.0019) | 4/10 ($0.0030) | 3/10 ($0.0032) | +2 / −3 | 25/26 → 24/26 | 1353/1400 → 1233/1400 | $0.00075 → $0.00107 (+43.8%) | **retire** |
| DeepSeek V4.1 Flash 1214 | 4/10 ($0.0030) | 4/10 ($0.0044) | **6/10** ($0.0053) | **+3 / −1** | 25/26 → 24/26 | **1324/1400 → 1363/1400** | **$0.00109 → $0.00088 (−19.2%)** | **advance** |
| Mistral 5 Nano | 6/10 ($0.0073) | 6/10 ($0.0111) | 5/10 ($0.0165) | +0 / −1 | 25/26 → 22/26 | 1378/1400 → 1235/1400 | $0.00184 → $0.00330 (+78.9%) | **retire** |

In [Trial 2](trials/inverted-clause-precedence/plan.json), the paired results differed by route.

- **DeepSeek V4.1 Flash 1214** passed 4/10 tasks with both `direct` (1,234/1,400 collision sequences) and `prose-checklist` (1,324/1,400). Against the checklist, `parnas-table` gained `water-lock-sluice`, `customs-bonded-release` and `aircraft-deicing-holdover` and lost `blood-bank-crossmatch`. It met the advancement criteria with two net gains and 19.2% lower cost per pass.
- **Ember 1.1 and HY4.1 Flash** each lost one net pass against the checklist. HY4.1 Flash gained `blood-bank-crossmatch` and `aircraft-deicing-holdover` but lost three other tasks.
- **Mistral 5 Nano** lost `pacemaker-blanking-gate` against both baselines. Its table response hit the 24,000-token limit on `subsea-blowout-preventer`, which both baselines also failed. Mean output tokens per call were 5,680.5 for direct, 8,802.6 for the checklist and 13,306.3 for the table.

### Limitations & next step

The [battery task](cases-inverted.mjs#L1105) omits `cellTempC` on the service step. The oracle assumes 25°C even though the specification only gives defaults for booleans. All 12 responses passed 140/140 random sequences and 1/2 simple sequences. The [observations](trials/inverted-clause-precedence/observations.json) give counts without identifying the failed step, so this task cannot establish a precedence error.

Both trials test single-function stateful JavaScript reducers (~143–145 sequences per task) with `repeats = 1` at temperature 0.2 and each route's minimum supported thinking level (`minimal` for Meta/Mistral, `none` for Tencent/DeepSeek). Advance `parnas-table` strictly as a **model-specific profile candidate for DeepSeek V4.1 Flash 1214** on build-stage repository specifications where override rules are scattered across documents, and keep it retired on the other three routes.

## Reproduce offline

Run these commands from the repository root:

```sh
node research/interventions/parnas-tables/check.mjs
node research/interventions/parnas-tables/analyze.mjs
node research/trials/registry.mjs
```
