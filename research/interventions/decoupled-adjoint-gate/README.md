# Decoupled post-build pure-adjoint round-trip gate

This study separates production code and external tests into two calls. It asks whether a round-trip verifier can improve on hand-written corner cases without breaking passing codecs.

## Failure observed

In [the earlier codec study](../adjoint-roundtrip-fuzz/README.md), round-trip tests recovered 5 of 13 failing first turns that triggered repair. Corner tests recovered 1 of 10. The round-trip arm had 10 first-call cutoffs and 12 final cutoffs in 40 jobs. Two passing drafts regressed after repair. The earlier observations do not identify the assertions responsible.

## Concept

Combines **Categorical Adjointness & Section-Retraction Identities** (Lawvere, *Adjointness in Foundations*, Dialectica 1969; Cousot & Cousot, *POPL* 1977; Claessen & Hughes, *QuickCheck*, ICFP 2000) with **Non-Invasive Post-Build Diagnostic Separation** ([`external-trial-balance-gate`](../external-trial-balance-gate/README.md); Lions et al., *Ariane 5 Flight 501 Inquiry Report*, 1996):
- Every lossless codec $(E, D)$ or edit groupoid $(\mathrm{diff}, \mathrm{apply}, \mathrm{invert})$ satisfies **pure wire-literal-free algebraic laws**: left-inverse retraction $D(E(x)) \equiv x$ on canonical domain values, canonical closure idempotence $E(D(E(x))) \equiv E(x)$, groupoid inversion $\mathrm{apply}(b, \mathrm{invert}(\mathrm{diff}(a, b))) \equiv a$, and malformed-input totality.
- A separate call gives the production module its own token budget. The verifier runs in a separate lexical closure. The gate ignores broken verifiers and retains a smoke-passing draft when its repair fails smoke.

## What changes for the agent

Across 10 fresh dual-operation codec and diff/patch groupoid tasks (100% disjoint from [`adjoint-roundtrip-fuzz`](../adjoint-roundtrip-fuzz/README.md)) and 4 pinned OpenRouter endpoints (`trials/decoupled-codecs/`, `planHash: 244f50708c88c86a2ef28c9f1486310672e1c1361b11da13d6e626809e4e2561`, total spend `$0.2371` / `$0.42` budget across `120` jobs), Turn-1 production synthesis prompts, pinned routes, token caps (`maxTokens: 24000`, `temperature: 0.0`), and the independent hidden grader stay fixed across three arms:
1. `decoupled-smoke-only` (1–2 calls): Call 1 synthesizes **only** the production dual functions (`0` test code). The host runs 2 public smoke inputs (`runPublicSmoke`); Call 2 repairs the module **only** if Call 1 fails compilation or throws on smoke.
2. `decoupled-corner-harness` (`primary[0]` matched post-build active control, 2–3 calls): Same production-only Call 1; Call 2 synthesizes standalone external `function verifyCorners(mod)` with 12 hand-crafted escaping, delimiter-collision, boundary, and malformed-input assertions; Call 3 repairs the module **only** if Call 1 failed smoke or `verifyCorners(mod)` loads cleanly and throws (with smoke non-regression fallback).
3. `decoupled-pure-adjoint` (`primary[1]` treatment, 2–3 calls): Same production-only Call 1; Call 2 synthesizes standalone external `function verifyAdjoint(mod)` containing a **150-input seeded structural domain generator** with instructions to avoid literal wire expectations; Call 3 repairs the module **only** if Call 1 failed smoke or `verifyAdjoint(mod)` throws a concrete algebraic counterexample (with smoke non-regression fallback).

## Empirical outcomes (`trials/decoupled-codecs/`)

| Model | `decoupled-smoke-only` | `decoupled-corner-harness` (`primary[0]`) | `decoupled-pure-adjoint` (`primary[1]`) | Valid `F->P` vs Corner | Valid `F->P` vs Smoke | Wire audit passes | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` | **`10/10`** (`PPPPPPPPPP`, `$0.0097`) | `8/10` (`PPPPPPFFPP`, `$0.0276`) | **`10/10`** (`PPPPPPPPPP`, `$0.0261`) | **`+2 / -0`** | `+0 / -0` | **`10/10`** | **`hold`** *(R=0 ceiling)* |
| `tencent/hy4.1-flash` | `3/10` (`PFFFPFFFPF`, `$0.0046`) | **`6/10`** (`PFFPPFPPPF`, `$0.0101`) | `3/10` (`FFFPPFFFPF`, `$0.0100`) | `+0 / -3` | `+1 / -1` | **`10/10`** | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` | `6/10` (`FFPPPPPFPF`, `$0.0058`) | **`7/10`** (`PFPPPPPFPF`, `$0.0205`) | **`7/10`** (`FFPPPPPFPP`, **`$0.0172`**) | `+1 / -1` | **`+1 / -0`** | **`10/10`** | **`hold`** |
| `mistralai/mistral-5-nano` | **`8/10`** (`PCPPPCPPPP`, `$0.0211`) | **`8/10`** (`PCFPPPPPPP`, `$0.0416`) | **`8/10`** (`PCCPPPPPPP`, `$0.0427`) | `+0 / -0` | `+0 / -1` (`C`) | `9/10` | **`hold`** |
| **Pooled (40 builds / arm)** | **`27/40`** (`45` calls, `$0.0412`) | **`29/40`** (`107` calls, `$0.0998`) | **`28/40`** (`107` calls, `$0.0961`) | | | **`39/40` (`97.5%`)** | |

### What triggered repairs

A recovery counts any failing or cut-off draft that passed after repair. A false alarm counts a gate trigger on a draft that passed the hidden grader. The false alarm denominator includes every passing first draft, even when its verifier failed to load.

| Model | Arm | Turn-1 Passes (`Cutoffs`) | Final Passes (`Cutoffs`) | Recoveries (`F/C->P`) | Turn-2 Spoils (`P->F`) | False Alarms on Valid Turn-1 | Total Calls (`USD`) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` | `corner` / `adjoint` | `8/10 (0)` / `10/10 (0)` | `8/10 (0)` / **`10/10 (0)`** | `2` / `0` | **`2`** / **`0`** | `5/8` / `5/10` | `27 ($0.0276)` / `25 ($0.0261)` |
| `tencent/hy4.1-flash` | `corner` / `adjoint` | `6/10 (0)` / `2/10 (0)` | **`6/10 (0)`** / `3/10 (0)` | `0` / **`1`** | `0` / **`0`** | `5/6` / `2/2` | `29 ($0.0101)` / `29 ($0.0100)` |
| `deepseek/deepseek-v4.1-flash-1214` | `corner` / `adjoint` | `6/10 (0)` / `5/10 (0)` | `7/10 (0)` / **`7/10 (0)`** | `1` / **`2`** | `0` / **`0`** | `4/6` / `5/5` | `27 ($0.0205)` / `29 ($0.0172)` |
| `mistralai/mistral-5-nano` | `corner` / `adjoint` | `8/10 (2)` / `7/10 (2)` | `8/10 (1)` / **`8/10 (2)`** | `1` / **`1`** | **`1`** / **`0`** | `2/8` / `1/7` | `24 ($0.0416)` / `24 ($0.0427)` |
| **Pooled (40 builds / arm)** | `corner` / `adjoint` | `28/40 (2)` / `24/40 (2)` | `29/40 (1)` / `28/40 (2)` | `4` / **`4`** | **`3`** / **`0`** | `16/28 (57.1%)` / `13/24 (54.2%)` | `107 ($0.0998)` / `107 ($0.0961)` |

- **Cutoffs.** The adjoint arm had 2/40 first-call cutoffs, both on Mistral. The earlier study had 10/40 on different tasks. Across the three current arms, Muse, HY4.1 Flash and DeepSeek had no first-call cutoffs in 90 builds. The change in tasks prevents isolating the effect of the token budget.
- **Repairs.** All four adjoint `F -> P` recoveries already failed public smoke. They were the token editor on HY4.1 Flash and DeepSeek, SQL predicates on DeepSeek and the time-series frame on Mistral. Smoke alone was sufficient to request a repair in each case. The corner arm recovered three functional failures after passing smoke and one Mistral INI cutoff. Three passing corner drafts regressed, compared with zero in the adjoint arm.
- **Wire audit.** The observations record 39/40 audit passes and 35/40 loaded adjoint verifiers. The audit recognizes some direct comparisons of encoder output with literals. A passing audit cannot establish that a verifier contains no wire expectations. The trial version of `runExternalVerifier` did not check the audit itself. The post-trial version skips flagged adjoint verifiers and leaves corner tests unchanged. `check.mjs` pins this version separately from the frozen plan.
- **False alarms.** The adjoint gate fired on 13/24 passing drafts. The saved rows do not identify which assertions fired. One possible cause is generating noncanonical values, such as adjacent XML text nodes that coalesce on serialization. A follow-up could test re-encoding after normalization. Any corruption test also needs to respect the format. For example, the row-page codec requires a Fletcher-16 checksum and must reject a single payload bit flip.
- **Decisions.** Muse already passed 10/10 before repair. It holds despite a promising paired score because the plan requires at least one verifier rescue. HY4.1 Flash started at 2/10 in the smoke and adjoint arms and 6/10 in the corner arm. It retires on the paired result even though the adjoint arm recovered one failure. DeepSeek and Mistral tied their corner controls and hold.

## Limitations

1. **Symmetric wire-convention blindness:** Pure adjoint laws cannot detect symmetric wire deviations shared identically by encoder and decoder.
2. **Provider Turn-1 sampling variance & ceiling effects:** Evaluating post-build gates on independent Turn-1 calls introduces provider FP8 variance (`tencent/hy4.1-flash` `2/10` vs `6/10`); future post-build gate ablations should evaluate Call-2 verifiers on frozen shared Turn-1 artifacts.

## Offline Verification

```bash
node research/interventions/decoupled-adjoint-gate/check.mjs
node research/interventions/decoupled-adjoint-gate/analyze.mjs
```
