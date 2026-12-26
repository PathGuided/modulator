# Oracle-free adjoint round-trip & canonical idempotence fuzzing

## 1. What failure did we observe, and where is the evidence?

Brute-force reference-oracle differential fuzzing (`refinement-model-fuzzing` and [`clean-room-oracle-fuzz`](../clean-room-oracle-fuzz/README.md)) excels when an optimized data structure admits a 15–35 line flat-array `NaiveOracle`. However, a large class of real production coding tasks has **no cheap brute-force reference oracle**: parsers and canonical formatters, binary TLV / Bencode wire codecs, LZ77 byte compressors, structural JSON or serialized text diff/patch engines, and bidirectional URL path routers. Writing a second `NaiveOracle` for an S-expression parser, precedence-aware query DSL, or LZ77 codec is nearly as complex and error-prone as writing the module itself.

When agents instead fall back to hand-written unit assertions (`unit-example-gate` or `adversarial-corner-tests`), two failures recur:
1. **Combinatorial escaping & precedence blind spots:** 6–12 hand-picked examples miss interactions such as right-nested `a AND (b AND c)` associativity vs left-nested `(a AND b) AND c`, raw `/` inside a percent-encoded URL route parameter (`decodeURIComponent` before `.split('/')`), UTF-8 byte length vs UTF-16 `.length` in binary framing, embedded `\n` inside length-prefixed text patch hunks, and overlapping `dist < len` LZ77 runs.
2. **Poor Turn-2 repair signal (`1/10` rescue rate on `adversarial-corner-tests`):** Hand-crafted adversarial corner tests frequently fail on brittle expected wire strings without isolating the algebraic asymmetry, converting only `1` of `10` caught Turn-1 defects into a passing Turn-2 repair across all 40 jobs in `trials/dual-codecs/`.

## 2. Which concept explains the failure?

- **Categorical Adjointness, Galois Connections & Section-Retraction Pairs** — F. William Lawvere (*Adjointness in Foundations*, *Dialectica* 23:281–296, 1969, https://doi.org/10.1111/j.1746-8361.1969.tb01194.x) and Patrick Cousot & Radhia Cousot (*Abstract Interpretation: A Unified Lattice Model for Static Analysis of Programs by Construction or Approximation of Fixpoints*, *POPL* 1977, https://doi.org/10.1145/512950.512973): Dual operations $(E, D)$ between structured values $\mathcal{V}$ and wire representations $\mathcal{W}$ satisfy **oracle-free commuting identities**: left-inverse retraction $D(E(x)) = x$, canonical closure idempotence $E(D(w)) = \mathrm{canon}(w)$ (hence $E(D(E(x))) = E(x)$), and for edit groupoids $(\mathrm{diff}, \mathrm{apply}, \mathrm{invert})$, $\mathrm{apply}(a, \mathrm{diff}(a, b)) = b$ and $\mathrm{apply}(b, \mathrm{invert}(\mathrm{diff}(a, b))) = a$.
- **Algebraic Property-Based Testing** — Koen Claessen and John Hughes (*QuickCheck: A Lightweight Tool for Random Testing of Haskell Programs*, *ICFP* 2000, https://doi.org/10.1145/351240.351266): Random structured domain generators paired with algebraic round-trip laws test arbitrary nested combinations with **zero external oracle**.
- **Analogy vs. evidence:** Category theory guarantees that any lossless codec/groupoid *must* satisfy round-trip retraction and closure idempotence, whereas whether affordable coding models can synthesize valid 150-input domain generators inside a single-turn `node:vm` finish gate that beat matched 12-case adversarial corner tests (`adversarial-corner-tests`) is tested prospectively in `trials/dual-codecs/`.

## 3. What changes for the agent, at what moment, and what stays fixed?

At the **Modulator `finish` self-test gate** on 10 dual-operation module tasks (up to 2 turns):

- **`unit-example-gate` (standard finish-gate baseline):** Turn 1 implements the required dual functions + `function runTests(mod)` with standard unit tests.
- **`adversarial-corner-tests` (matched active control, `primary[0]`):** Turn 1 implements the required dual functions + `function runTests(mod)` containing **12 hand-crafted adversarial corner-case unit assertions** covering escaping, delimiter/keyword collisions, empty-vs-null, 53-bit integers, multi-byte UTF-8/`0xff` bytes, and malformed-input rejection.
- **`adjoint-roundtrip-fuzz` (treatment, `primary[1]`):** Turn 1 implements the required dual functions + `function runTests(mod)` containing a **150-input seeded structural value generator** testing **only oracle-free round-trip invertibility, canonical re-encoding idempotence, diff/patch groupoid inversion, and malformed-input rejection**—with zero reference oracle.
- **What stays fixed across all 3 arms:** The 10 dual-operation specifications, the `node:vm` finish gate (`600ms` timeout), the conditional Turn-2 repair rule (Turn 2 runs **only** if `runTests(mod)` throws, using the exact same Turn-2 repair prompt across all 3 arms), pinned OpenRouter routes (`allow_fallbacks: false`), `temperature: 0`, `maxTokens: 24000`, and the exhaustive hidden bidirectional grader (`180` seeded traces + compactness + immutability + malformed rejection).

## 4. What improvement do we predict, and where could it cause harm?

- **Prediction:** `adjoint-roundtrip-fuzz` will catch asymmetric escaping, precedence, byte-length, and framing defects and convert significantly more Turn-1 failures into verified Turn-2 repairs than `adversarial-corner-tests`.
- **Where it could cause harm:**
  1. **Single-turn token competition:** Co-generating *both* directions of a parser/serializer/diff-patcher *and* a recursive 150-input AST/byte generator in a single Turn-1 completion increases output + reasoning token pressure, risking `24,000`-token length cutoffs on verbose reasoning models.
  2. **Symmetric wire-format drift & residual literal checks:** Pure round-trip testing ($D(E(x)) = x$) cannot detect symmetric deviations shared by `encode` and `decode`; conversely, if a model slips a hand-written literal wire expectation (e.g., `diffText(a, a) === "PATCH1\n"` for non-empty `a`) into its fuzzer, it re-introduces oracle hallucination.

---

## Prospective trial results (`trials/dual-codecs`)

- **Frozen `planHash`:** `59552d34e2140aab5101feddd6054db1f11c0d5fc50a6eab5153902a9cfea2c0`
- **Schedule:** 4 pinned models × 3 arms × 10 dual-operation tasks × 1 repeat = **120 jobs** (170 total LLM calls)
- **Total spend:** **`$0.355998 USD`** (within `$0.38` budget)

### Per-model paired scorecard (`primary`: `adjoint-roundtrip-fuzz` vs `adversarial-corner-tests`)

| Model (Pinned Provider) | `unit-example-gate` | `adversarial-corner-tests` | `adjoint-roundtrip-fuzz` | Primary Total Gains / Losses (`valid F->P`) | Cost / Pass (`control` -> `treatment`) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` (`Meta`) | 5/10 (`50.0%`) | 5/10 (`50.0%`) | **6/10 (`60.0%`)** | `+2 / -1` (`+2 valid`) | `$0.00453` -> **`$0.00402` (`-11.3%`)** | **`hold`** |
| `tencent/hy4.1-flash` (`Tencent fp8`) | **4/10 (`40.0%`)** | 2/10 (`20.0%`, 1C) | 2/10 (`20.0%`, 2C) | `+1 / -1` (`+1 valid`) | `$0.00889` -> `$0.00975` (`+9.7%`) | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto fp8`) | 0/10 (`0.0%`, 8C) | 2/10 (`20.0%`, 7C) | **3/10 (`30.0%`, 6C)** | `+1 / -0` (`+0 valid`, `+1` vs C) | `$0.02406` -> **`$0.01864` (`-22.5%`)** | **`hold`** |
| `mistralai/mistral-5-nano` (`Mistral`) | 4/10 (`40.0%`, 3C) | 4/10 (`40.0%`, 6C) | **5/10 (`50.0%`, 4C)** | `+2 / -1` (`+0 valid`, `+2` vs C) | `$0.00656` -> **`$0.00656` (`0.0%`)** | **`hold`** |
| **Pooled (40 jobs / arm)** | **13/40 (`32.5%`)** | **13/40 (`32.5%`)** | **16/40 (`40.0%`)** | **`+6 raw / -3 losses` (`+3 valid`)** | **`$0.00883` -> `$0.00827` (`-6.3%`)** | **3 `hold`, 1 `retire`** |

### Mechanistic finish-gate diagnostics (40 jobs / arm across all 4 models)

| Arm | Turn-1 Passes (Before Gate) | Final Passes (After Gate) | Gate Triggers | True Defect Catches | False Alarms | Turn-2 Rescues (`!t1 -> P`) | Turn-2 Spoils (`t1 -> !P`) | Cutoffs | Total Calls | Total USD (`USD / pass`) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `unit-example-gate` | 10/40 (`25.0%`) | 13/40 (`32.5%`) | 15 | 11 | **4 (`26.7%`)** | 3 | **0** | **11** | **55** | **`$0.10895`** (`$0.00838`) |
| `adversarial-corner-tests` | 12/40 (`30.0%`) | 13/40 (`32.5%`) | 15 | 10 | 5 (`33.3%`) | 1 | **0** | 14 | **55** | `$0.11476` (`$0.00883`) |
| `adjoint-roundtrip-fuzz` | **13/40 (`32.5%`)** | **16/40 (`40.0%`)** | **20** | **13** | 7 (`35.0%`) | **5** | 2 | 12 | 60 | `$0.13229` (**`$0.00827`**) |

### Key scientific findings

1. **5× higher Turn-2 rescue conversion than `adversarial-corner-tests` (`5` rescues vs `1` rescue) and directional gains on 3 of 4 models (`16/40` vs `13/40`):** On `meta/muse-ember-1.1`, `adjoint-roundtrip-fuzz` caught `2` real Turn-1 defects (`escaped-csv-typed-table` and `filter-query-dsl-codec`) and rescued **both (`2/2 = 100%`)**, cutting cost per pass by `-11.3%` (`$0.00402` vs `$0.00453`, while `adversarial-corner-tests` rescued `0/2`). Across all 4 models, throwing a concrete round-trip/idempotence counterexample rescued `5` defective Turn-1 builds (`escaped-csv-typed-table`, `filter-query-dsl-codec`, `uri-query-nested-codec`, `lz-backref-byte-codec`) with **zero reference oracle**.
2. **Why single-turn co-generation stopped 1 net gain short of `advance`:**
   - *Turn-1 token competition on reasoning endpoints:* Implementing both halves of a parser/serializer/diff-patcher plus its test suite in a single Turn-1 generation caused `deepseek/deepseek-v4.1-flash-1214` (`effort: low`) to average `~21,956` reasoning tokens (`6` cutoffs on `adjoint-roundtrip-fuzz` vs `7` on `adversarial-corner-tests` and `8` on `unit-example-gate`) and caused `4` vs `6` cutoffs on `mistralai/mistral-5-nano`. On `tencent/hy4.1-flash` (`effort: none`), adding a complex Turn-1 test harness degraded Turn-1 codec quality relative to lightweight `unit-example-gate` (`4/10 -> 2/10`).
   - *Residual literal-expectation leakage (`1` spoil on Muse Ember 1.1):* Muse Ember 1.1's lone regression (`serialized-text-diff-patch`, which kept its net gain at `+1` vs the `+2` `advance` threshold) happened because its fuzzer hardcoded a wrong literal wire string `idExpected = "PATCH1\n"` for non-empty `diffText(a, a)` instead of asserting pure algebraic identity `applyTextPatch(a, diffText(a, a)) === a`.
3. **Next architectural test:** Decouple `adjoint-roundtrip-fuzz` into a dedicated **post-build finish-gate call** (after Turn 1 emits only the dual codec) and prohibit literal wire-string expectations inside algebraic law assertions.

### Limitations & offline verification

- Self-contained single-module JS dual codecs, diff/patchers, and routers (`10` tasks, `1` repeat per model/arm); cannot detect symmetric wire-standard deviations shared identically by `encode` and `decode`.
- Reproduce all 10 reference codecs, finish-gate checks, and observation/scorecard reconciliation offline without API keys:

```bash
node research/interventions/adjoint-roundtrip-fuzz/check.mjs
node research/interventions/adjoint-roundtrip-fuzz/analyze.mjs
node research/trials/registry.mjs
```
