# Compile multi-clause prose into a disjoint-complete condition table before coding

In the [deviation guide-words trials](../deviation-guide-words/README.md), 33 of 51 rejected builds failed a single hidden check, and the residual defects that neither plain requirement review nor HAZOP guide words repaired sat where two rules of the specification met. When prose specifications state normal behavior, exemptions, emergency overrides, and audit/conservation invariants in separate thematic paragraphs, affordable coding models tend to emit sequential `if (...) return ...` chains in paragraph order—silently misordering simultaneous overrides or skipping cross-cutting state updates on rejected transitions.

Aerospace requirements engineers encountered the same failure mode on the Naval Research Laboratory A-7E operational flight program ([Heninger, IEEE TSE 1980](https://doi.org/10.1109/TSE.1980.230472); [Parnas, Asmis & Madey, Science of Computer Programming 1991](https://doi.org/10.1016/0167-6423(91)90005-I)). Software Cost Reduction (SCR) replaces prose conditionals with Condition-Action Tables governed by two formal obligations: **disjointness** ($C_i \land C_j = \text{false}$ for $i \neq j$, forcing explicit override resolution whenever two clauses overlap) and **completeness** ($\bigvee_i C_i = \text{true}$, leaving no state combination unspecified). In safety-critical engineering, human analysts author and verify SCR tables offline; asking a language model to compile prose into a disjoint-complete table inside its own completion before writing code is an analogy rather than established evidence.

Before synthesizing a stateful JavaScript transition reducer from a multi-clause specification, the `parnas-table` arm instructs the model to partition overlapping clauses into mutually exclusive rows with an explicit precedence winner and full state-field update vector per row (under 350 words), then emit the fenced JavaScript implementation. A length-matched active planning control (`prose-checklist`, primary baseline) writes a numbered requirement-by-requirement checklist under 350 words before emitting code, and a `direct` baseline emits code immediately. The specifications, model routes, token cap (`24000`), and deterministic `node:vm` oracle graders stay fixed across all arms.

We predict `parnas-table` will outperform `prose-checklist` on 2-way and 3-way rule-collision sequences while preserving 1-way accuracy. Potential harms include state-space explosion on high-arity specifications (truncating or oversimplifying rows to fit the 350-word table budget), reasoning-token inflation on endpoints with mandatory thinking, and paying extra output tokens when the prose order already mirrors execution precedence.

## Results

We ran two prospective paired trials totaling **264 pinned OpenRouter calls ($0.144008)**. Together they isolate *when* SCR condition tables help and *which* model endpoint benefits:

1. **Top-down guard-first prose (`scr-condition-tables`, 144 calls, $0.065894, 0 cutoffs):** When specifications already list high-priority terminal/fault latches in the opening paragraphs and normal defaults last ([cases.mjs](cases.mjs)), `direct` synthesis passed **46/48 (95.8%)**, leaving no room to satisfy the two-gain threshold (**hold** across all four models).
2. **Happy-path-first prose (`inverted-clause-precedence`, 120 calls, $0.078114, 1 cutoff):** When fresh specifications present normal operations first, cross-cutting counters second, and top-priority emergency latches in the final paragraphs ([cases-inverted.mjs](cases-inverted.mjs)), `direct` accuracy dropped from **95.8% to 42.5% (17/40)**. On these inverted specifications, **DeepSeek V4.1 Flash 1214 advanced** (`4/10` `direct` → `4/10` `prose-checklist` → **`6/10` `parnas-table`**, **−19.2% cost per pass** vs `prose-checklist`), whereas **Muse Ember 1.1, HY4.1 Flash, and Mistral 5 Nano retired `parnas-table`** in favor of `prose-checklist` or `direct`.

### Trial 1: Guard-first specifications ([`scr-condition-tables`](trials/scr-condition-tables/result.json))

| Route | `direct` | `prose-checklist` (control) | `parnas-table` | Paired gains / losses vs control | 2-way+ collision vectors (`control` → `table`) | Cost / pass (`control` → `table`) | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Muse Ember 1.1 | 12/12 ($0.0052) | 12/12 ($0.0074) | 12/12 ($0.0079) | +0 / −0 | 1715/1715 → 1715/1715 | $0.00062 → $0.00066 (+6.6%) | **hold** |
| HY4.1 Flash | 11/12 ($0.0018) | 11/12 ($0.0027) | 11/12 ($0.0035) | +0 / −0 | 1633/1715 → 1633/1715 | $0.00024 → $0.00031 (+28.8%) | **hold** |
| DeepSeek V4.1 Flash 1214 | 11/12 ($0.0027) | 10/12 ($0.0045) | 11/12 ($0.0052) | +1 / −0 | 1571/1715 → 1679/1715 | $0.00045 → $0.00047 (+4.4%) | **hold** |
| Mistral 5 Nano | 12/12 ($0.0037) | 12/12 ($0.0062) | 12/12 ($0.0151) | +0 / −0 | 1715/1715 → 1715/1715 | $0.00052 → $0.00126 (+144.7%) | **hold** |

In [Trial 1](trials/scr-condition-tables/plan.json), sequential paragraph-to-`if` translation naturally aligned with guard priority on 11 of 12 tasks (the sole shared miss on HY4.1 Flash and DeepSeek was `clearing-margin-gate`, where post-step margin transition rules coupled back to pre-step fee deductions). Notably, `prose-checklist` caused one regression on DeepSeek (`warehouse-agv-zone`, dropping collision accuracy from 1679/1715 to 1571/1715) that `parnas-table` recovered.

### Trial 2: Happy-path-first specifications ([`inverted-clause-precedence`](trials/inverted-clause-precedence/result.json))

| Route | `direct` | `prose-checklist` (control) | `parnas-table` | Paired gains / losses vs control | 1-way vectors (`control` → `table`) | 2-way+ collision vectors (`control` → `table`) | Cost / pass (`control` → `table`) | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Muse Ember 1.1 | 4/10 ($0.0064) | 5/10 ($0.0078) | 4/10 ($0.0083) | +0 / −1 | 25/26 → 25/26 | 1385/1400 → 1326/1400 | $0.00156 → $0.00209 (+33.6%) | **retire** |
| HY4.1 Flash | 3/10 ($0.0019) | 4/10 ($0.0030) | 3/10 ($0.0032) | +2 / −3 | 25/26 → 24/26 | 1353/1400 → 1233/1400 | $0.00075 → $0.00107 (+43.8%) | **retire** |
| DeepSeek V4.1 Flash 1214 | 4/10 ($0.0030) | 4/10 ($0.0044) | **6/10** ($0.0053) | **+3 / −1** | 25/26 → 24/26 | **1324/1400 → 1363/1400** | **$0.00109 → $0.00088 (−19.2%)** | **advance** |
| Mistral 5 Nano | 6/10 ($0.0073) | 6/10 ($0.0111) | 5/10 ($0.0165) | +0 / −1 | 25/26 → 22/26 | 1378/1400 → 1235/1400 | $0.00184 → $0.00330 (+78.9%) | **retire** |

In [Trial 2](trials/inverted-clause-precedence/plan.json), placing normal operations first exposed sharp endpoint divergence:
- **Why DeepSeek V4.1 Flash 1214 advances:** At `reasoning: none`, DeepSeek's `direct` pass rate fell to 4/10 (1234/1400 collision vectors, 88.1%). A sequential `prose-checklist` preserved document order and stayed at 4/10 (1324/1400 collisions). Compiling a disjoint-complete `parnas-table` forced override inversion before coding, rescuing `water-lock-sluice`, `customs-bonded-release`, and `aircraft-deicing-holdover` (+3 valid gains against 1 loss on `blood-bank-crossmatch`, 1363/1400 collision vectors = 97.4%) while cutting cost per pass by **19.2%** relative to `prose-checklist`.
- **Why Ember 1.1, HY4.1 Flash, and Mistral 5 Nano retire `parnas-table`:** Endpoints with mandatory internal `minimal` thinking already perform precedence reordering (`direct` 6/10 on Mistral 5 Nano; `prose-checklist` 5/10 and 98.9% collision accuracy on Ember 1.1). Asking Mistral 5 Nano to also verify a formal SCR table inflated mean output from 2,245–5,400 tokens to >11,000 tokens and caused one 24,000-token cutoff on `subsea-blowout-preventer`. On HY4.1 Flash, compressing five interacting clauses into a `<350`-word table fixed 2 tasks (`blood-bank-crossmatch`, `aircraft-deicing-holdover`) but omitted sub-branches on 3 others.

### Limitations & next step

Both trials test single-function stateful JavaScript reducers (~143–145 sequences per task) with `repeats = 1` at temperature 0.2 and each route's minimum supported thinking level (`minimal` for Meta/Mistral, `none` for Tencent/DeepSeek). Advance `parnas-table` strictly as a **model-specific profile candidate for DeepSeek V4.1 Flash 1214** on build-stage repository specifications where override rules are scattered across documents, and keep it retired on the other three routes.

## Reproduce offline

Run these commands from the repository root:

```sh
node research/interventions/parnas-tables/check.mjs
node research/interventions/parnas-tables/analyze.mjs
node research/trials/registry.mjs
```
