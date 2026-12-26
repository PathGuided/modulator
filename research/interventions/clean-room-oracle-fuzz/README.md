# Clean-room reference-oracle differential witness

## 1. What failure did we observe, and where is the evidence?

Post-build witnessing in `@pathguided/modulator` faces a sharp two-sided failure documented across prior trials:

1. **Blind static unit probes miss deep stateful defects (`0/4` rescues):** In [`clean-room-blind-witness`](../clean-room-blind-witness/README.md) (`trials/stage-a-public-api-surface`), blinding the witness to builder implementation code and asking for **3 static hand-computed counterexample probes** was retired with **`0/4` rescues**. Without seeing the implementation, 3 static probes rarely land on the exact multi-step state transition where an optimized structure diverges.
2. **White-box 3-probe witnesses hallucinate hand-computed outputs and occasionally anchor on plausible cleanup code:** Showing the witness `CandidateImpl` (`--witness self`) risks same-family code anchoring on bugs that look like intentional state cleanup (e.g., deleting a drained flow's virtual finish time in Start-Time Fair Queueing), while hand-computed assertions suffer high **Oracle-Hallucination False-Alarm Rates** on valid builds (`5/12 = 41.7%` false alarms on valid optimized controls in this trial, spoiling 1 working build).

## 2. Which concept explains the failure?

- **Clean-Room Software Engineering & Independent Statistical Certification** — Harlan D. Mills, Michael Dyer, and Richard C. Linger (*Cleanroom Software Engineering*, *IEEE Software* 4(5):19–25, 1987, https://doi.org/10.1109/MS.1987.231413): Cleanroom separates development from specification-only certification driven by **statistical operational sampling** rather than hand-picked white-box path tests.
- **Data Representation Refinement & Differential Testing** — C.A.R. Hoare (*Proof of Correctness of Data Representations*, *Acta Informatica* 1:271–281, 1972, https://doi.org/10.1007/BF00289507), Leslie Lamport (*The Temporal Logic of Actions*, *ACM TOPLAS* 16(3):872–923, 1994, https://doi.org/10.1145/177492.177726), and William M. McKeeman (*Differential Testing for Software*, *Digital Technical Journal* 10(1):100–107, 1998): An optimized representation $C$ is verified by commuting against an unoptimized specification state machine $A$ (`NaiveOracle`) across randomized operation traces without hand-calculating expected outputs.
- **Analogy vs. evidence:** Cleanroom certification and Hoare/Lamport refinement motivate separating `(Spec, PublicSignature)` oracle synthesis from `CandidateImpl`, but whether a blind 200-trace `NaiveOracle` fuzzer actually beats Modulator's shipped white-box 3-probe witness (`code-visible-3probe-witness`)—or hits a black-box state-space reachability bottleneck—requires direct prospective measurement.

## 3. What changes for the agent, at what moment, and what stays fixed?

At the **post-build witness stage** (evaluating 12 fixed candidate builds `CandidateImpl` that already pass smoke unit tests: `9` subtle stateful/indexed `*-bug` builds and `3` valid `<35ms` optimized `*-ok` controls):

- **`code-visible-3probe-witness` (shipped white-box baseline, `primary[0]`):** Call 1 sees `(Spec, CandidateImpl)` and writes `function runWitness(Impl)` with up to 3 deterministic counterexample probes.
- **`blind-3probe-witness` (clean-room static-probe control):** Call 1 sees **only `(Spec, PublicSignature)`** (blinded to `CandidateImpl`) and writes `function runWitness(Impl)` with up to 3 deterministic counterexample probes.
- **`clean-room-oracle-fuzz` (treatment, `primary[1]`):** Call 1 sees **only `(Spec, PublicSignature)`** (blinded to `CandidateImpl`) and writes `class NaiveOracle` (a 15–35 line unoptimized brute-force specification model) plus a 200-trace seeded PRNG differential fuzzer inside `function runWitness(Impl)` throwing the first minimal diverging trace.
- **What stays fixed across all 3 arms:** The 12 candidate builds (zero comments in `CandidateImpl`), the `node:vm` witness sandbox (`600ms` timeout), the conditional Call-2 repair rule (Call 2 runs **only** if `runWitness(CandidateImpl)` compiles and throws, using the exact same Call-2 repair prompt across all 3 arms), pinned OpenRouter routes (`allow_fallbacks: false`), `temperature: 0`, `maxTokens: 24000`, and the independent two-gate grader (200-trace hidden specification oracle + `<=160ms` large-`N` complexity benchmark rejecting $O(N)$ naive cheats).

## 4. What improvement do we predict, and where could it cause harm?

- **Prediction:** `clean-room-oracle-fuzz` should outperform `blind-3probe-witness` in bug catches and cut false alarms below both 3-probe arms, testing whether 200 randomized traces suffice to overcome implementation blindness against `code-visible-3probe-witness`.
- **Where it could cause harm:**
  1. **Black-box state-space bottlenecking:** Uniform random traces synthesized without seeing `CandidateImpl`'s internal lazy-deletion heaps or version checks may have vanishingly low probability ($<10^{-5}$) of hitting narrow compound temporal preconditions (such as acking, re-enqueuing, and re-claiming the same job ID with a longer TTL before its first lease expires), causing `clean-room-oracle-fuzz` to stay silent on bugs that white-box code inspection spots immediately.
  2. Domains without a compact 15–35 line brute-force state model (parsers, wire codecs, structural diff/patch engines) cannot cheaply write `NaiveOracle`; those domains are evaluated separately in [`adjoint-roundtrip-fuzz`](../adjoint-roundtrip-fuzz/README.md).

---

## Prospective trial results (`trials/post-build-witness`)

- **Frozen `planHash`:** `3bf0fa3ccbf5ddf23a07cd153b208b86a6fcf8501cca9d3514fc5a9aebef6e6d`
- **Schedule:** 4 pinned models × 3 arms × 12 tasks (`9` `*-bug` + `3` `*-ok`) × 1 repeat = **144 jobs** (235 total LLM calls)
- **Total spend:** **`$0.143198 USD`** (within `$0.38` budget)

### Per-model paired scorecard (`primary`: `clean-room-oracle-fuzz` vs `code-visible-3probe-witness`)

| Model (Pinned Provider) | `code-visible-3probe-witness` | `blind-3probe-witness` | `clean-room-oracle-fuzz` | Primary Valid Gains / Losses | Primary Cost (`control` -> `treatment`) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` (`Meta`) | **12/12** (`100.0%`) | 8/12 (`66.7%`) | 8/12 (`66.7%`) | `+0 / -4` | `$0.01463` -> `$0.00824` | **`retire`** |
| `tencent/hy4.1-flash` (`Tencent fp8`) | **7/12** (`58.3%`) | 6/12 (`50.0%`) | 5/12 (`41.7%`) | `+2 / -4` | `$0.00503` -> `$0.00438` | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto fp8`) | **11/12** (`91.7%`) | 8/12 (`66.7%`) | 9/12 (`75.0%`) | `+1 / -3` | `$0.02620` -> `$0.01583` | **`retire`** |
| `mistralai/mistral-5-nano` (`Mistral`) | **11/12** (`91.7%`, 1C) | 7/12 (`58.3%`) | 8/12 (`66.7%`) | `+0* / -4` (`+1` vs C) | `$0.01394` -> `$0.00677` | **`retire`** |
| **Pooled (48 jobs / arm)** | **41/48 (`85.4%`)** | **29/48 (`60.4%`)** | **30/48 (`62.5%`)** | **`+3 valid / -15 losses`** | **`$0.05980` -> `$0.03522` (`-41.1%`)** | **4 `retire`** |

### Mechanistic witness diagnostics (36 buggy candidates + 12 valid optimized controls per arm)

| Arm | Witness Compile OK | Bug Catches (`9` bugs × 4) | Bug Rescues (`9` bugs × 4) | False Alarms on Valid Controls (`3` ok × 4) | Valid Builds Spoiled | Cutoffs | Total Calls | Total USD (`USD / pass`) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `code-visible-3probe-witness` | 47/48 (`97.9%`) | **33/36 (`91.7%`)** | **30/36 (`83.3%`)** | 5/12 (`41.7%`) | 1/12 (`8.3%`) | 1 | 86 | `$0.05980` (`$0.00146`) |
| `blind-3probe-witness` | **48/48 (`100.0%`)** | 23/36 (`63.9%`) | 17/36 (`47.2%`) | 3/12 (`25.0%`) | **0/12 (`0.0%`)** | **0** | 74 | `$0.04818` (`$0.00166`) |
| `clean-room-oracle-fuzz` | **48/48 (`100.0%`)** | 26/36 (`72.2%`) | 18/36 (`50.0%`) | **1/12 (`8.3%`)** | **0/12 (`0.0%`)** | **0** | 75 | **`$0.03522` (`$0.00117`)** |

### Key scientific findings

1. **Why implementation blinding must be retired (`30/48` vs `41/48`):** Even with `48/48` (`100%`) valid `NaiveOracle` synthesis and 200 random traces per witness, **blinding the witness to `CandidateImpl` suffers severe black-box state-space bottlenecking** on compound precondition bugs. On `expiring-work-lease-queue-bug`, `clean-room-oracle-fuzz` wrote a 100% accurate `NaiveOracle` on all 4 models yet triggered `0/4` times (`code-visible-3probe-witness` rescued `4/4`): hitting the stale lease-heap entry required acking a leased job, re-enqueuing the same `jobId`, and re-claiming it with a longer TTL *before* the original lease timestamp expired ($p < 10^{-5}$ under uniform short-TTL random walks, whereas white-box inspection immediately read the missing version tag in `_reap`).
2. **Where `NaiveOracle` differential evaluation outperformed both 3-probe arms:**
   - Against retired `blind-3probe-witness`, `clean-room-oracle-fuzz` increased bug catches (`23/36 -> 26/36`), cut false alarms by `3x` (`3/12 -> 1/12`), reduced total spend by **`-26.9%`**, and achieved the **lowest cost per pass of all 3 arms (`$0.00117` vs `$0.00146` white-box and `$0.00166` blind-3probe)**.
   - On `wfq-packet-scheduler-bug`—where deleting `lastFinish[flow]` upon queue drain looks like intentional cleanup to a white-box reader—`clean-room-oracle-fuzz` caught and rescued **`4/4` (`100%`)** across all 4 models (vs `3/4` white-box, `2/4` blind-3probe).
   - Across the 12 valid control runs, white-box `code-visible-3probe-witness` raised **`5/12` (`41.7%`) false alarms** from hand-computed probe arithmetic (spoiling `lazy-xor-popcount-ok` on HY4.1 Flash), whereas `clean-room-oracle-fuzz` cut false alarms to **`1/12` (`8.3%`) with `0/12` spoiled builds**.
3. **Architectural implication for `--modulator-witness`:** Retire clean-room blinding (`retire` on all 4 models), keep `--witness` **code-visible** so trace generation targets actual branch guards and lazy-deletion queues, and evaluate those white-box traces against a `NaiveOracle` rather than hand-computed probe expectations.

### Limitations & offline verification

- Single-class JS stateful data structures (`12` tasks, `1` repeat per model/arm); multi-file I/O services and non-oracle parser/codec tasks are outside this scope.
- Reproduce all task invariants, witness sandbox checks, two-gate complexity benchmarks, and observation/scorecard reconciliation offline without API keys:

```bash
node research/interventions/clean-room-oracle-fuzz/check.mjs
node research/interventions/clean-room-oracle-fuzz/analyze.mjs
node research/trials/registry.mjs
```
