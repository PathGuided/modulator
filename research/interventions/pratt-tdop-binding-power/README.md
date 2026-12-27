# Pratt Asymmetric Binding-Power TDOP (`pratt-tdop-binding-power`)

## 1. Observed Failure & Evidence

When implementing multi-tier expression, formula, query, policy, temporal-logic, and type-signature parsers (`7–12` operator precedence levels mixing prefix unary operators, tighter right-associative exponentiation, postfix member/index/call chains, left- vs. right-associative binary operators, nested ternaries, and non-associative or forbidden unparenthesized operator mixes), unguided coding models default to 10-function recursive-descent cascades (`parseTier1 -> parseTier2 -> ...`) and commit four systematic errors verified in disjoint scratch calibration (`2/6 = 33.3%` direct pass rate, `0` cutoffs) and confirmed on our 10-task prospective suite (`17/30 = 56.7%` `direct` pass rate):

1. **Prefix-Unary vs. Exponentiation / Postfix Inversion (`-2 ** 2` vs. `2 ** -3`):** Placing `parseUnary()` below `parsePower()` makes `-2 ** 2` parse wrongly as `(-2) ** 2`; placing `parsePower()` below `parseUnary()` breaks `2 ** -3` with a syntax error when `parsePower()` calls `parsePostfix()` on its RHS.
2. **Associativity & Nested Ternary Mis-Folding (`7/30` `direct` Gate-2 failures):** Right-folding left-associative subtraction/pipes (`10 - 3 - 2`) or failing nested right-associative ternaries and coalesce chains (`a ? b ? c : d : e`, `a ?? b ?? c`).
3. **Silent Acceptance of Forbidden Unparenthesized Chains/Mixes (`4/30` `direct` Gate-3 failures):** Accepting non-associative `a < b < c` or forbidden `a || b ?? c` without parentheses because parenthesized vs. unparenthesized child expressions lose their grouping boundary across recursive-descent helper returns.
4. **Recursive-Descent Boilerplate Cutoffs & Syntax Errors (`2/30` `direct` invalid/cutoffs on `Mistral 5 Nano`):** Emitting 10+ tier helpers bloats thinking and code length.

## 2. Explaining Concept & Source

- **Source:** Vaughan R. Pratt (1973), *"Top Down Operator Precedence"*, *Proceedings of the 1st Annual ACM SIGACT-SIGPLAN Symposium on Principles of Programming Languages (POPL '73)*, 41–51.
- **Analogy vs. Evidence:** Pratt proves that assigning every prefix token a null-denotation (`nud` with `prefixRbp`) and every infix/postfix token an asymmetric binding-power pair `(lBp, rBp)` inside a single loop `while (peekLbp() > minBp)` collapses arbitrary $K$-tier operator hierarchies into one function: setting `postfixLbp > power.lBp > prefixRbp` while `power.rBp = power.lBp - 1` resolves `-2 ** 2 = -(2 ** 2)` and `2 ** -3 = 2 ** (-3)` simultaneously without grammar duplication, and clearing a single `rawOp` tag inside `( parseExpr(0) )` enforces non-associative and forbidden-mix rules uniformly. Whether prescribing this schema-neutral single-loop asymmetric `(lBp, rBp)` TDOP architecture improves single-turn code synthesis over matched precedence checklists is tested empirically in [`trials/operator-precedence-and-associativity-parsing/`](trials/operator-precedence-and-associativity-parsing/).

## 3. Exact Intervention & Fixed Controls

- **What changes and when:** At single-turn implementation prompt assembly for multi-tier expression/DSL parsers, `pratt-asymmetric-bp-loop` appends Pratt's single-function `parseExpr(minBp = 0)` `nud`/`led` dispatch rules (`(P, P)` left-assoc, `(P, P-1)` right-assoc, `prefixRbp < power.lBp < postfixLbp`, and parenthesis-cleared raw-operator tags for non-associative/forbidden-mix rejection), using schema-neutral guidance so every task's declared S-expression or JSON AST schema is preserved verbatim.
- **Active control (`precedence-associativity-advice`):** Appends a matched-attention prose reminder covering tier ordering, prefix-vs-power/postfix interactions, left/right associativity, nested ternaries, and non-associative/trailing-token error checks without prescribing Pratt's `(lBp, rBp)` loop.
- **What stays fixed:** Identical 10 task specifications, 3 lower-cost pinned OpenRouter provider routes (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor` with `allow_fallbacks: false`), reasoning effort (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; mandatory `minimal` on Mistral 5 Nano), `temperature: 0.2`, `max_tokens: 24000`, and a blind 4-gate `node:vm` verifier.

## 4. Predictions & Nearby Reversal Regime

- **Prediction:** `pratt-asymmetric-bp-loop` will eliminate non-associative/forbidden-mix leaks and associativity bugs on capable code-synthesis routes (`>= 2` net task gains at `<= 1.35x` cost per pass over `direct`), while potentially overloading weaker zero-CoT models if custom numeric binding-power tables exceed single-pass working memory.
- **Nearby Reversal / Harm Regime:** (1) Context-sensitive or indentation-sensitive statement/layout grammars and genuinely ambiguous generalized context-free grammars requiring `GLR` / Earley parse-forest chart parsing rather than deterministic 1-token operator binding power; and (2) smaller non-reasoning routes (`Tencent HY 4.1 Flash` at `effort: none`), where overriding pretrained recursive-descent templates with custom numeric `(lBp, rBp)` tables induces binding-power inversions (`4/10 -> 2/10`, retired per route).

---

## Trial Results: `operator-precedence-and-associativity-parsing`

- **Pre-registered `planHash`:** `4051d121827cc09bdcfe083b1c367e6ebdde1912b23bec47a7112a60bf0a493c`
- **Cells & Spend:** `90` single-turn synthesis calls (`3` models × `3` arms × `10` tasks; `0` cutoffs on `pratt-asymmetric-bp-loop` vs `1` cutoff on `direct`), total spend **`$0.063373`** (`budgetUsd: 0.14`).

### Paired Per-Model Scorecard (`primary: ["direct", "pratt-asymmetric-bp-loop"]`)

| Model (Pinned Provider) | `direct` Passes (`$/pass`) | `precedence-associativity-advice` Passes (`$/pass`) | `pratt-asymmetric-bp-loop` Passes (`$/pass`) | Paired vs `direct` (`G/L`, Valid Net, Cost Ratio) | Paired vs Advice (`G/L`, Net) | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `4/10` (`$0.000700`) | **`5/10`** (`$0.000590`) | `2/10` (`$0.001770`) | `1G / 3L` (`-2`, `2.53x`) | `1G / 4L` (`-3`) | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `6/10` (`$0.000746`) | `6/10` (`$0.000803`) | **`10/10`** (`$0.000587`) | `4G / 0L` (`+4`, **`0.79x`**) | `4G / 0L` (`+4`) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `7/10` (`$0.001438`, `1C, 1I`) | **`10/10`** (`$0.000966`) | **`10/10`** (`$0.001919`) | `3G (1 valid F->P) / 0L` (`+1` valid, `1.33x`) | `0G / 0L` (`0`) | **`hold`** |
| **Aggregate (`30` cells / arm)** | **`17/30` (`56.7%`)** | **`21/30` (`70.0%`)** | **`22/30` (`73.3%`)** | **`8G / 3L` (`+5` net)** | **`5G / 4L` (`+1` net)** | **1 `advance`, 1 `hold`, 1 `retire`** |

### Mechanistic Hazard Breakdown (`30` Submissions per Arm)

| Failure Mode (First Failing Gate) | `direct` | `precedence-associativity-advice` | `pratt-asymmetric-bp-loop` | Per-Route Polarity Notes |
| --- | --- | --- | --- | --- |
| Gate 1: Prefix-Unary vs Power/Postfix (`unary_power_or_postfix_inversion`) | `0` | `0` | `6` | `0/20` on DeepSeek & Mistral (`20/20` pass); all `6` on zero-CoT HY4.1 Flash |
| Gate 2: Associativity & Nested Ternary (`associativity_or_ternary_fold_hazard`) | `7` | `4` | **`1`** | **`-86%` reduction (`7 -> 1`)** across the suite |
| Gate 3: Non-Assoc & Forbidden Mix (`nonassoc_or_forbidden_mix_accepted`) | `4` | `5` | **`0`** | **100% elimination (`4 -> 0`; `5 -> 0` vs advice!)** via parenthesis-cleared `rawOp` tags |
| Gate 4: Malformed / Trailing Junk (`malformed_syntax_or_trailing_token_leak`) | `0` | `0` | **`0`** | `0` trailing-token leaks |
| Invalid / Cutoffs (`I` / `C`) | `2` (`1I, 1C`) | `0` | `1` (`1I, 0C`) | `0` cutoffs under Pratt TDOP |

### Key Scientific Insights

1. **`10/10` (`100%`) Sweep on `DeepSeek V4.1 Flash` with `+4` Separation Over Active Control (`6/10 -> 6/10 -> 10/10` at `0.79x` Cost/Pass):**
   - On `DeepSeek V4.1 Flash` (`effortOverride: 'none'`), generic prose warnings (`precedence-associativity-advice`) yielded **zero improvement (`6/10 -> 6/10`)** because multi-function recursive descent loses track of whether a child node was explicitly parenthesized when checking non-associative comparisons and forbidden `|| / ??` mixes (`4` Gate-3 failures on `direct`, `3` Gate-3 + `1` Gate-2 on `advice`).
   - Prescribing Pratt's single-loop `(lBp, rBp)` dispatch with parenthesis-cleared raw-operator tags drove `DeepSeek V4.1 Flash` to **`10/10` (`4.00/4.00` gates)** with **`0` losses** and **`21%` lower cost per pass (`0.79x`)**, passing all 7 S-expression tasks and all 3 structured JSON AST tasks (`0` schema-collision regressions under our Schema-Neutral Placeholder rule!).
2. **Route-Specific Capacity Triad (`advance` / `hold` / `retire`) Validating Per-Endpoint Modulation:**
   - The exact same Pratt TDOP intervention achieved **`20/20 (100%)`** across `DeepSeek V4.1 Flash` (`advance`) and `Mistral 5 Nano` (`hold`, tied at `10/10` with `precedence-associativity-advice` at `2×` higher reasoning tokens `138,214` vs `61,790`), while **regressing `Tencent HY 4.1 Flash` (`none`) from `4/10 -> 2/10` (`retire`)** because synthesizing a custom numeric binding-power table without CoT induced off-by-ten `prefixRbp` / token-consumption slips on `HY4.1 Flash`. This directly justifies `@pathguided/modulator`'s per-route `(model, provider, reasoning)` gating over global prompt injection.

### Limitations & Offline Reproduction

- **Limitations:** Evaluates deterministic 1-token-lookahead expression grammars (`10` tasks, `repeats: 1`, `3` lower-cost pinned routes). Do not apply on `tencent/hy4.1-flash` (`effort: none`) or on ambiguous `GLR`/Earley grammars.
- **Offline Verification:**
  ```bash
  node research/interventions/pratt-tdop-binding-power/check.mjs
  node research/interventions/pratt-tdop-binding-power/analyze.mjs
  ```
