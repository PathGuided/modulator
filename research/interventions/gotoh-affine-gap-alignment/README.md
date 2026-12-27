# Does Gotoh's three-matrix affine-gap state machine and state-locked traceback eliminate Bellman crossover and state-jumping errors on sequence and trace alignment?

The original grader recorded **21/30 passes** with three-state guidance, compared with 16/30 for direct prompts and 22/30 for advice. HY4.1 Flash met the advance threshold. DeepSeek and Mistral each lost two tasks against direct prompts, exceeding the one-loss limit. The 90 calls cost $0.048157.

**Grading limitation.** The original grader could accept missing scores, invalid endpoints and incomplete alignments on large inputs. The current grader checks finite scores on feasible cases, bounds the endpoints and replays the returned alignments at both sizes. The logs retain marks and failure categories but omit the submitted code. We cannot regrade the original submissions or determine how the corrections would change the decisions. `analyze.mjs` reproduces the historical scores. `check.mjs` tests the revised grader with reference and deliberately flawed solutions.

## Four design questions

- **What failure did you observe, and where is the evidence?** Across global DNA, Smith-Waterman local motif, shotgun dovetail suffix-prefix overlap, glocal adapter fitting, $O(NK)$ banded long-read, protein substitution-matrix, asymmetric minimum-cost telemetry-log, mRNA-to-genome spliced-intron CIGAR, quality-weighted, and two-piece concave long-indel alignment (`N, M <= 1,100` dense, `9,200` banded), four possible failure modes are (1) collapsing into one `dp[i][j]` matrix with a `prevOp` flag (violating Bellman optimality whenever $0 < M[i][j-1] - I[i][j-1] < \text{gapOpen}$, e.g. scoring `-11` instead of `+1` on `"GCTC"` vs `"GGGAACT"` under `match=10, mismatch=-8, open=12, ext=1`), (2) omitting adjacent `I <-> D` switches (`D` from `I - open - ext`) when `2 * (open + ext) < |mismatch|`, (3) state-jumping traceback (`argmax(M, D, I)` per step instead of staying locked in `D`/`I` along `- extend`, emitting transcripts whose true affine score disagrees with `optimalScore`), and (4) $O(N^2 M + N M^2)$ gap-length loops. Disjoint 2-task calibration (`cal-gotoh-manuscript-scribe-collation` and `cal-gotoh-seismogram-semi-global-trigger`) scored `2/6` (`33.3%`) on `direct` and `4/6` (`66.7%`) on `advice` with `0` cutoffs across the three lower-cost [pinned OpenRouter routes](../../../docs/current-pinned-providers.md).
- **Which concept might explain the failure?** [Osamu Gotoh (*Journal of Molecular Biology* 1982, 162(3):705–708)](https://doi.org/10.1016/0022-2836(82)90398-9) showed that affine gap penalties $g(L) = \text{open} + L \cdot \text{extend}$ (and $k$-piece concave minima $\min_r (\text{open}_r + L \cdot \text{extend}_r)$) satisfy Bellman's principle of optimality in $O(NM)$ time only when the DP state space is lifted from $(i, j)$ to $(i, j, s)$ with separate values and predecessor-state pointers for `M` (pair aligned), `D` (active A-deletion run), and `I` (active B-insertion run), initialized to $-\infty$ on unreachable boundary states and traced back as a state-locked finite automaton $(i, j, s) \to (i', j', \text{from}_s[i, j])$.
- **What exactly changes for the agent, at what moment, and what stays fixed?** Each cell runs one independent single-turn synthesis call (`temperature: 0.2`, `reasoning.effort = "none"` and `max_tokens: 16384` on HY4.1 Flash and DeepSeek V4.1 Flash; `"minimal"` and `max_tokens: 32768` on Mistral 5 Nano) over identical task specifications:
  - `direct` (`primary[0]`): exact domain specification, unambiguous affine objective formula, and exported JavaScript API.
  - `affine-gap-dp-advice` (matched active control): appends a 32-word reminder to maintain separate match, deletion, and insertion dynamic-programming states so affine gap opening and gap extension penalties are scored and traced back accurately in $O(N \cdot M)$ time without quadratic gap-length scans.
  - `gotoh-three-matrix-state-machine` (`primary[1]`): prescribes a concise (~215-word) Gotoh architecture covering (1) flat typed-array state tables (`matM`, `matD`, `matI` + `Uint8Array` predecessor-state pointers `fromM`, `fromD`, `fromI`, or `(2*K + 1)` band indexing), (2) `-Infinity` (`+Infinity` for minimization) impossible boundaries and adjacent `I <-> D` gap switches, and (3) state-locked `(let i, j, st)` backpointer traversal.
- **What improvement do you predict? Where could the same intervention cause harm?** Under registered `criteria` (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxExtraUsdPerAttempt: 0.004`, `maxExtraMeanMs: 25000`) gated on non-inferiority against `affine-gap-dp-advice`, we predicted accuracy gains on models lacking reliable 3-state traceback idioms. Two boundaries limit or reverse the prescription: (1) **whole-chromosome megabase alignment (`N, M >= 50,000` unbanded)** or **smooth logarithmic gap costs (`a + b * log L`)**, which exceed quadratic `O(NM)` memory or constant-state recurrences and require Myers-Miller (1988) linear-space divide-and-conquer Gotoh or concave-minima queues; and (2) **polarity and boundary anchoring on stronger models**, where writing concrete maximization expressions (`- extend`) or global traceback loops can leak negative signs into minimization tasks or trace past column `j = 0` on free-overhang semi-global variants.

## Prospective results (`three-state-affine-gap-sequence-alignment`)

[Trial plan](trials/three-state-affine-gap-sequence-alignment/plan.json) (`planHash: 359e592e09a7dc8cda51df018e8e26addf865015872115c58348d325ce15df6c`) evaluated 10 disjoint affine-gap tasks (`dna-global-affine-needleman-gotoh`, `smith-waterman-local-affine-motif-aligner`, `dove-tail-overlap-read-assembler`, `glocal-adapter-amplicon-fitting-aligner`, `banded-affine-high-similarity-drift-aligner`, `weighted-substitution-matrix-protein-gotoh`, `asymmetric-indel-telemetry-log-reconciler`, `mrna-cdna-intron-exon-splice-aligner`, `position-weighted-confidence-profile-gotoh`, and `piecewise-double-affine-long-indel-aligner`; `repeats: 1`, 90 calls, total spend `$0.048157` against a `$0.18` ceiling). See [anonymized observations](trials/three-state-affine-gap-sequence-alignment/observations.json) and [scored results](trials/three-state-affine-gap-sequence-alignment/result.json).

| Model (pinned provider) | `direct` (`primary[0]`) | `affine-gap-dp-advice` | `gotoh-three-matrix-state-machine` (`primary[1]`) | Score + traceback failures (`dir / adv / gotoh`) | Paired $\Delta$ vs `direct` (vs `advice`) | Cost / pass (`direct -> gotoh`, ratio) | Decision |
| --- | ---: | ---: | ---: | :---: | :---: | --- | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 2/10 | 4/10 | **5/10** | `4 / 4 / 5` (`4 -> 0` recon/err!) | **`+4 / -1`** (`+3 / -2`) | $0.001230 -> $0.000523 (**`0.43x`**; **`0.77x` vs `advice`**) | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 7/10 | **9/10** | 8/10 | **`3 / 1 / 0`** | `+3 / -2` (`+1 / -2`) | $0.000738 -> $0.000613 (**`0.83x`**; **`0.94x` vs `advice`**) | `retire` |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 7/10 | **9/10** | 8/10 | `3 / 0 / 2` | `+3 / -2` (`+1 / -2`) | $0.001038 -> $0.001112 (`1.07x`) | `retire` |
| **Pooled (30 builds / arm)** | **16/30 (`53.3%`)** | **22/30 (`73.3%`)** | **21/30 (`70.0%`)** | **`10 / 5 / 7`** | **`+10 / -5`** (`+5 / -6`) | **$0.000931 -> $0.000782 (`0.84x`)** | **1 `advance`, 2 `retire`** |

*(Above, "Score + traceback failures" sums `bellmanCrossoverOrSuboptimalScores` + `stateJumpingTracebackMismatches`; `sequenceReconstructionOrBandViolations` + `runtimeOrApiErrors` dropped `4 -> 2 -> 0` on HY4.1 Flash, `0 -> 0 -> 2` on DeepSeek V4.1 Flash, and `0 -> 1 -> 0` on Mistral 5 Nano, with `0` timeouts and `0` cutoffs across all 90 cells.)*

### What the recorded failures show

- HY4.1 Flash recorded four reconstruction or runtime errors with direct prompts, two with advice and none with three-state guidance. Five guided answers still failed score or traceback checks.
- DeepSeek lost the dovetail and adapter fitting tasks against direct prompts. Both received the reconstruction or band violation label. Tracing into a free prefix is one possible explanation.
- Mistral lost the telemetry and banded tasks against direct prompts. Using maximization signs in the telemetry cost minimization task could explain a wrong score. The log does not retain returned costs or establish this cause.

## Scope and limitations

- **Algorithmic boundary (`10` tasks, `repeats: 1`, `90` calls across 3 low-cost endpoints):** Multi-matrix Gotoh DP applies to linear/affine and $k$-piece concave gap costs over moderate lengths (`N, M <= 2,500` dense, `<= 20,000` banded). Megabase global alignment requires Myers-Miller (1988) $O(N + M)$ linear-space divide-and-conquer Gotoh, and smooth non-piecewise concave penalties require Miller-Myers $O(NM \log(N+M))$ candidate lists.
A holdout could test whether explicitly distinguishing minimization from maximization and free prefixes from paid gaps helps. Independent holdout validation is required before promoting `gotoh-three-matrix-state-machine` on `tencent/hy4.1-flash`.

## Offline verification

Run these commands from the repository root without API access:

```bash
node research/interventions/gotoh-affine-gap-alignment/check.mjs
node research/interventions/gotoh-affine-gap-alignment/analyze.mjs
```
