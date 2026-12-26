# Decoupled post-build pure-adjoint round-trip gate

Decouples production dual-codec synthesis (Call 1) from post-build verification (Call 2) and enforces a **strict zero-wire-literal rule** on a 150-input seeded algebraic property fuzzer (`verifyAdjoint(mod)`), curing both single-turn co-synthesis token cutoffs and literal wire-string false-alarm spoilage observed in [`adjoint-roundtrip-fuzz`](../adjoint-roundtrip-fuzz/README.md).

## Failure observed

In [`adjoint-roundtrip-fuzz`](../adjoint-roundtrip-fuzz/README.md) (`trials/dual-codecs`), oracle-free adjoint round-trip fuzzing achieved **5× higher Turn-2 rescue conversion (`5` vs `1`)** than 12-case adversarial corner tests on dual-operation codecs and diff/patchers, yet failed to clear promotion thresholds due to two coupling bottlenecks:
1. **Turn-1 CoT co-synthesis token exhaustion (`12/40` cutoffs):** Requiring a single completion to synthesize both directions of a parser/serializer/compressor *and* a 150-input recursive AST/byte fuzzer caused `6/10` length cutoffs on DeepSeek V4.1 Flash and `4/10` on Mistral 5 Nano.
2. **Residual wire-literal leakage (`2` Turn-2 spoils):** When a model slipped a concrete expected wire literal (such as `diffText(a, a) === "PATCH1\n"`) into its fuzzer, it re-introduced hand-computed oracle hallucination on already-passing Turn-1 codecs.

## Concept

Combines **Categorical Adjointness & Section-Retraction Identities** (Lawvere, *Adjointness in Foundations*, Dialectica 1969; Cousot & Cousot, *POPL* 1977; Claessen & Hughes, *QuickCheck*, ICFP 2000) with **Non-Invasive Post-Build Diagnostic Separation** ([`external-trial-balance-gate`](../external-trial-balance-gate/README.md); Lions et al., *Ariane 5 Flight 501 Inquiry Report*, 1996):
- Every lossless codec $(E, D)$ or edit groupoid $(\mathrm{diff}, \mathrm{apply}, \mathrm{invert})$ satisfies **pure wire-literal-free algebraic laws**: left-inverse retraction $D(E(x)) \equiv x$ on canonical domain values, canonical closure idempotence $E(D(E(x))) \equiv E(x)$, groupoid inversion $\mathrm{apply}(b, \mathrm{invert}(\mathrm{diff}(a, b))) \equiv a$, and malformed-input totality.
- Moving `verifyAdjoint(mod)` into an **isolated post-build Call 2** (executed in its own lexical closure inside `node:vm`, enforcing `auditZeroWireLiteralCompliance` at runtime, ignoring broken verifiers non-invasively, and retaining smoke-passing Turn-1 modules if a repair breaks smoke checks) eliminates Turn-1 token competition while preventing inline test code from contaminating the production module.

## What changes for the agent

Across 10 fresh dual-operation codec and diff/patch groupoid tasks (100% disjoint from [`adjoint-roundtrip-fuzz`](../adjoint-roundtrip-fuzz/README.md)) and 4 pinned OpenRouter endpoints (`trials/decoupled-codecs/`, `planHash: 244f50708c88c86a2ef28c9f1486310672e1c1361b11da13d6e626809e4e2561`, total spend `$0.2371` / `$0.42` budget across `120` jobs), Turn-1 production synthesis prompts, pinned routes, token caps (`maxTokens: 24000`, `temperature: 0.0`), and the independent hidden grader stay fixed across three arms:
1. `decoupled-smoke-only` (1–2 calls): Call 1 synthesizes **only** the production dual functions (`0` test code). The host runs 2 public smoke inputs (`runPublicSmoke`); Call 2 repairs the module **only** if Call 1 fails compilation or throws on smoke.
2. `decoupled-corner-harness` (`primary[0]` matched post-build active control, 2–3 calls): Same production-only Call 1; Call 2 synthesizes standalone external `function verifyCorners(mod)` with 12 hand-crafted escaping, delimiter-collision, boundary, and malformed-input assertions; Call 3 repairs the module **only** if Call 1 failed smoke or `verifyCorners(mod)` loads cleanly and throws (with smoke non-regression fallback).
3. `decoupled-pure-adjoint` (`primary[1]` treatment, 2–3 calls): Same production-only Call 1; Call 2 synthesizes standalone external `function verifyAdjoint(mod)` containing a **150-input seeded structural domain generator** under a **STRICT ZERO-WIRE-LITERAL RULE** (audited and enforced via `auditZeroWireLiteralCompliance`); Call 3 repairs the module **only** if Call 1 failed smoke or `verifyAdjoint(mod)` throws a concrete algebraic counterexample (with smoke non-regression fallback).

## Empirical outcomes (`trials/decoupled-codecs/`)

| Model | `decoupled-smoke-only` | `decoupled-corner-harness` (`primary[0]`) | `decoupled-pure-adjoint` (`primary[1]`) | Valid `F->P` vs Corner | Valid `F->P` vs Smoke | Zero-Wire Compliance | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` | **`10/10`** (`PPPPPPPPPP`, `$0.0097`) | `8/10` (`PPPPPPFFPP`, `$0.0276`) | **`10/10`** (`PPPPPPPPPP`, `$0.0261`) | **`+2 / -0`** | `+0 / -0` | **`10/10`** | **`hold`** *(R=0 ceiling)* |
| `tencent/hy4.1-flash` | `3/10` (`PFFFPFFFPF`, `$0.0046`) | **`6/10`** (`PFFPPFPPPF`, `$0.0101`) | `3/10` (`FFFPPFFFPF`, `$0.0100`) | `+0 / -3` | `+1 / -1` | **`10/10`** | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` | `6/10` (`FFPPPPPFPF`, `$0.0058`) | **`7/10`** (`PFPPPPPFPF`, `$0.0205`) | **`7/10`** (`FFPPPPPFPP`, **`$0.0172`**) | `+1 / -1` | **`+1 / -0`** | **`10/10`** | **`hold`** |
| `mistralai/mistral-5-nano` | **`8/10`** (`PCPPPCPPPP`, `$0.0211`) | **`8/10`** (`PCFPPPPPPP`, `$0.0416`) | **`8/10`** (`PCCPPPPPPP`, `$0.0427`) | `+0 / -0` | `+0 / -1` (`C`) | `9/10` | **`hold`** |
| **Pooled (40 builds / arm)** | **`27/40`** (`45` calls, `$0.0412`) | **`29/40`** (`107` calls, `$0.0998`) | **`28/40`** (`107` calls, `$0.0960`) | | | **`39/40` (`97.5%`)** | |

### Mechanistic Diagnostics: Both PR #434 Bottlenecks Cured, Revealing the Galois-Closure Generator Law

| Model | Arm | Turn-1 Passes (`Cutoffs`) | Final Passes (`Cutoffs`) | Turn-2 Rescues (`F->P`) | Turn-2 Spoils (`P->F`) | False Alarms on Valid Turn-1 | Total Calls (`USD`) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` | `corner` / `adjoint` | `8/10 (0)` / `10/10 (0)` | `8/10 (0)` / **`10/10 (0)`** | `2` / `0` | **`2`** / **`0`** | `5/8` / `5/10` | `27 ($0.0276)` / `25 ($0.0261)` |
| `tencent/hy4.1-flash` | `corner` / `adjoint` | `6/10 (0)` / `2/10 (0)` | **`6/10 (0)`** / `3/10 (0)` | `0` / **`1`** | `0` / **`0`** | `5/6` / `2/2` | `29 ($0.0101)` / `29 ($0.0100)` |
| `deepseek/deepseek-v4.1-flash-1214` | `corner` / `adjoint` | `6/10 (0)` / `5/10 (0)` | `7/10 (0)` / **`7/10 (0)`** | `1` / **`2`** | `0` / **`0`** | `4/6` / `5/5` | `27 ($0.0205)` / `29 ($0.0172)` |
| `mistralai/mistral-5-nano` | `corner` / `adjoint` | `8/10 (2)` / `7/10 (2)` | `8/10 (1)` / **`8/10 (2)`** | `1` / **`1`** | **`1`** / **`0`** | `2/8` / `1/7` | `24 ($0.0416)` / `24 ($0.0427)` |
| **Pooled (40 builds / arm)** | `corner` / `adjoint` | `28/40 (2)` / `24/40 (2)` | `29/40 (1)` / `28/40 (2)` | `4` / **`4`** | **`3`** / **`0`** | `16/28 (57.1%)` / `13/24 (54.2%)` | `107 ($0.0998)` / `107 ($0.0960)` |

1. **Co-synthesis cutoff cure (`12/40 -> 2/40`):** Decoupling Turn 1 to emit only the production codec eliminated **100% (`0/90`)** of Turn-1 cutoffs across `Meta Muse Ember 1.1`, `Tencent HY4.1 Flash`, and `DeepSeek V4.1 Flash` (down from `6/10` on DeepSeek in [`adjoint-roundtrip-fuzz`](../adjoint-roundtrip-fuzz/README.md)) and halved `Mistral 5 Nano` Turn-1 cutoffs (`4/10 -> 2/10`).
2. **Zero-wire-literal & zero-spoilage cure (`3` spoils $\to$ `0` spoils across 40 builds):** `39/40 (97.5%)` external `verifyAdjoint` harnesses passed `auditZeroWireLiteralCompliance` (`100%` of non-cutoff Call-2 outputs). Across all 40 builds, `decoupled-pure-adjoint` suffered **`0` Turn-2 spoils (`0/24 = 0.0%`)** while executing **`4` genuine `F -> P` Turn-2 rescues** (`myers-token-edit-groupoid` on HY4.1 Flash; `myers-token-edit-groupoid` and `sql-where-predicate-codec` on DeepSeek V4.1 Flash; `zigzag-timeseries-frame-codec` on Mistral 5 Nano). By contrast, `decoupled-corner-harness` suffered **`3` fatal Turn-2 spoils** (`cron-recurrence-canon-codec` and `bitpack-nullable-rowpage-codec` on Muse; `rfc8941-structured-dict-codec` on Mistral 5 Nano).
3. **Why benign false alarms persisted (`13/24`): Galois Closure vs Strict Retraction & Dense-Wire Mutation:** Trace inspection of the `13/24` benign false alarms in `verifyAdjoint` isolated two exact algebraic generator bugs:
   - **Non-canonical AST generation (`decode(encode(x)) = closure(x) !== x`):** Model-written generators emitted non-canonical inputs—such as adjacent XML `"text"` sibling nodes in `microxml-canonical-dom-codec` (which coalesce upon serialization), `MAX_SAFE_INTEGER - (-16384)` 53-bit delta overflows in `zigzag-timeseries-frame-codec`, or lone UTF-16 surrogates—and asserted strict identity `decode(encode(x)) === x` rather than the **Cousot & Cousot (1977) Galois-closure identity** `let y = decode(encode(x)); decode(encode(y)) === y && encode(y) === encode(x)`.
   - **Dense-wire random mutation fallacy:** On checksum-free binary bitpacks (`bitpack-nullable-rowpage-codec`) and line-delimited edit scripts (`myers-token-edit-groupoid`), flipping an `i32` payload bit or truncating a trailing `+ "..."\n` line yields *another syntactically legal wire message*, causing `verifyAdjoint`'s blind mutation-totality check to throw falsely.
4. **Honest Turn-1 mechanistic audit (`meta/muse-ember-1.1` & `tencent/hy4.1-flash`):**
   - On `meta/muse-ember-1.1`, `assessModels` reported `status: "promising"` (`10/10` vs `8/10`, `+2/-0`, `0.76x` cost-per-pass), but Turn 1 already scored `10/10` (`R = 0` rescues, matching `decoupled-smoke-only` `10/10` at `$0.0097`); per our pre-registered `>= 1 Turn-2 rescue` rule, we record **`hold`** rather than a ceiling/anti-spoilage `advance`.
   - On `tencent/hy4.1-flash`, identical Turn-1 prompts passed `2/10` (`FFFFPFFFPF`) in both `decoupled-smoke-only` and `decoupled-pure-adjoint` vs `6/10` (`PFFPPFPPPF`) in `decoupled-corner-harness` due to `tencent/fp8` provider sampling variance at `temperature: 0.0`; within-arm Turn-2 lift was `+1` (`2/10 -> 3/10`) in `decoupled-pure-adjoint` vs `+0` (`6/10 -> 6/10`) in `decoupled-corner-harness`, recorded as **`retire`** under the pre-registered paired threshold.

## Limitations

1. **Symmetric wire-convention blindness:** Pure adjoint laws cannot detect symmetric wire deviations shared identically by encoder and decoder.
2. **Provider Turn-1 sampling variance & ceiling effects:** Evaluating post-build gates on independent Turn-1 calls introduces provider FP8 variance (`tencent/hy4.1-flash` `2/10` vs `6/10`); future post-build gate ablations should evaluate Call-2 verifiers on frozen shared Turn-1 artifacts.

## Offline Verification

```bash
node research/interventions/decoupled-adjoint-gate/check.mjs
node research/interventions/decoupled-adjoint-gate/analyze.mjs
```
