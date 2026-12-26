# Dijkstra half-open interval canonicalization and elementary coordinate sweep

## 1. What failure does this target?

When implementing temporal, calendar, billing, firewall, license-concurrency, SLA, and timeline-editing algorithms that mix **inclusive discrete bounds** (`[startDay, endDay]`, `[loIp, hiIp]`, `[sourceInFrame, sourceOutFrame]`, single-second milestone coupons `[t, t]`) with **half-open timestamps** (`[startMin, endMin)`, turnaround envelopes `[arrival, departure + buffer)`), ad-hoc pairwise `<=`/`<` endpoint branching systematically fails on:

1. **Touching-vs-overlapping fencepost ambiguities** (`[10, 20)` touching `[20, 30)` vs inclusive `[10, 19]` adjacent to `[20, 29]` via `19 + 1 === 20`).
2. **Multi-hole internal containment splits** (`[0, 100)` minus `[20, 40)` and `[60, 80)` splitting one span into three fragments, or retraction/first-match ACL rules shadowing arbitrary interior sub-ranges).
3. **Entity/tab deduplication across overlapping intervals** (where naive `+1/-1` event counters double-count a single user holding two overlapping browser tabs or duplicate promo IDs).
4. **Conditional output coalescing & caller-input mutation** (merging touching segments only when effective tier/zone/source/contiguous-frame attributes match, without sorting caller arrays in place).

## 2. What runtime intervention is applied?

Combines **Edsger W. Dijkstra's (1982, *EWD831*) Half-Open `[lo, hi)` Interval Convention**, **James F. Allen's (1983, *Commun. ACM*) Temporal Interval Algebra**, and **Bentley & Ottmann's (1979, *IEEE Trans. Comput.*) Elementary Sweep-Line Partition** into a 3-stage architecture:

1. **Stage 1 — Ingress Canonicalization to `[lo, hi)`:** Convert every input span into Dijkstra half-open `[lo, hi)` coordinates in one shared atomic integer unit before any comparison (inclusive integer `[a, b] -> [a, b + 1)`, inclusive day `d -> [d * U, (d + 1) * U)`, dropping empty `lo >= hi`, and probing points `p` via `lo <= p && p < hi`). Under `[lo, hi)`, measure is `hi - lo`, overlap is strictly `Math.max(a.lo, b.lo) < Math.min(a.hi, b.hi)`, and touching is strictly `a.hi === b.lo || b.hi === a.lo`.
2. **Stage 2 — Coordinate Compression / Elementary Atomic Sweep:** Collect all relevant finite endpoints into a sorted unique `coords` array. Every elementary cell `[coords[i], coords[i + 1])` has uniform active membership (`span.lo <= coords[i] && coords[i + 1] <= span.hi`), turning multi-hole subtractions, precedence overrides, deduplicated user/promo sets, and ACL shadowing into a flat per-cell evaluation followed by coalescing `prev.hi === cur.lo` cells when output attributes match.
3. **Stage 3 — Egress Projection:** Project coalesced `[lo, hi)` segments back to the required output convention (`[lo, hi)` or inclusive `[lo, hi - 1]`) without mutating caller inputs.

## 3. How is the active control matched?

Trial `trials/temporal-interval-canonicalization/` (`planHash: 46e7104bd20970a7a8ca68cf02ff5bc390dfb4be0040bafb74822cd3328c615d`, total spend `$0.0297` / `$0.14` budget across `90` single-call builds, `0` cutoffs, `0` invalids) evaluates three arms across 10 disjoint mixed-convention interval tasks (`80` seeded adversarial cases per task = `800` cases per arm inside a `350ms` IIFE-isolated `node:vm` sandbox) on the 3 low-cost pinned OpenRouter endpoints:

- **`direct` (`primary[0]`):** Exact problem specification and function signature only.
- **`interval-boundary-caution` (matched-attention active prose control):** Adds defensive boundary reminder (*"Pay close attention to inclusive vs exclusive interval endpoints, touching vs overlapping boundaries, nested containment splits, empty ranges, and sorting"*) without prescribing `[lo, hi)` ingress canonicalization or coordinate-compressed elementary sweep.
- **`dijkstra-half-open-sweep` (`primary[1]` treatment):** Injects the explicit 3-stage `[lo, hi)` ingress canonicalization $\to$ elementary coordinate-compressed sweep $\to$ egress projection architecture.

### Paired Per-Model Outcomes (`trials/temporal-interval-canonicalization/`)

| Model | `direct` (`primary[0]`) | `interval-boundary-caution` | `dijkstra-half-open-sweep` (`primary[1]`) | Valid `F->P` vs Direct | Valid `F->P` vs Caution | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `3/10` (`FFPFPFFFFP`, `$0.0017`) | `6/10` (`FPPPPFFPFP`, `$0.0019`) | **`8/10`** (`PPPPFPFPPP`, `$0.0020`) | **`+6 / -1`** | **`+3 / -1`** | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` | `9/10` (`FPPPPPPPPP`, `$0.0027`) | `9/10` (`PPPPPFPPPP`, `$0.0032`) | **`10/10`** (`PPPPPPPPPP`, `$0.0032`) | `+1 / -0` | `+1 / -0` | **`hold`** *(9/10 ceiling)* |
| `mistralai/mistral-5-nano` | **`8/10`** (`PPPFPFPPPP`, `$0.0047`) | **`8/10`** (`PPPPPFPFPP`, `$0.0037`) | `7/10` (`PPPPFFPFPP`, `$0.0067`) | `+1 / -2` | `+0 / -1` | **`retire`** |
| **Pooled (30 builds / arm)** | **`20/30`** (`$0.0091`) | **`23/30`** (`$0.0088`) | **`25/30`** (`$0.0119`) | | | |

### Mechanistic Diagnostics: Non-Reasoning Flash Gain vs Mandatory-Reasoning Inflation

| Model | Arm | Boundary / Split Failures | Runtime Errors | Mean Output Tokens | Cost per Pass (`USD`) |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` / `caution` / `dijkstra` | **`6`** / `4` / **`1`** | `1` / `0` / `1` | `1,050` / `1,136` / `1,121` | `$0.000577` / `$0.000317` / **`$0.000249`** (`0.43x`) |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` / `caution` / `dijkstra` | `1` / `1` / **`0`** | `0` / `0` / `0` | `1,063` / `1,281` / `1,136` | `$0.000304` / `$0.000356` / `$0.000316` (`1.04x`) |
| `mistralai/mistral-5-nano` | `direct` / `caution` / `dijkstra` | `2` / `2` / `3` | `0` / `0` / `0` | `3,656` / `2,834` / **`5,148`** (`1.41x`) | `$0.000586` / `$0.000462` / `$0.000952` (`1.63x`) |

1. **6× Boundary-Failure Reduction on Non-Reasoning `tencent/hy4.1-flash` (`3/10 -> 8/10`, `-56.9%` cost-per-pass):** Without internal reasoning tokens (`reasoning: none`), `HY4.1 Flash` failed `7/10` tasks on `direct` (`6` mixed-convention boundary/split failures + `1` runtime crash). Generic caution prose recovered half the deficit (`6/10`), whereas the 3-stage Dijkstra `[lo, hi)` canonical sweep reached **`8/10`** (`+6/-1` vs `direct`, `+3/-1` vs `caution`) with only `7%` extra output tokens (`1,050 -> 1,121`), slashing cost-per-pass **56.9%** (`$0.000577 -> $0.000249`). On `deepseek/deepseek-v4.1-flash-1214` (`reasoning: none`), `dijkstra-half-open-sweep` reached **`10/10` (`0` errors across all 800 test cases)**.
2. **Contraindication on Mandatory-Reasoning `mistralai/mistral-5-nano` (`8/10 -> 7/10`):** On `mistral-5-nano` (`reasoning: minimal` mandatory, already `8/10` on `direct`), prescribing the 3-stage architecture inflated reasoning + code output **1.41×** (`3,656 -> 5,148` tokens, `$0.0047 -> $0.0067`) and caused a domain index-comparison slip (`retraction.index < span.index` instead of `>` on `override-schedule-flattener`)—demonstrating that heavy structural scaffolds should target fast non-reasoning workhorses rather than endpoints whose built-in CoT already performs coordinate canonicalization.

## 4. What is the decision rule and status?

- **`tencent/hy4.1-flash` — `advance` (`status: promising`):** `3/10 -> 8/10` (`+6/-1` vs `direct`, `+3/-1` vs `interval-boundary-caution`, `0.43x` cost-per-pass). Next step: validate on an independent holdout mixed-convention interval corpus before profile promotion.
- **`deepseek/deepseek-v4.1-flash-1214` — `hold` (`status: inconclusive`):** `9/10 -> 10/10` (`+1/-0` vs both `direct` and `interval-boundary-caution`, `0` boundary errors); held due to `9/10` `direct` ceiling.
- **`mistralai/mistral-5-nano` — `retire` (`status: harmful`):** `8/10 -> 7/10` (`+1/-2` vs `direct`, `1.63x` cost-per-pass).

## Nearby Reversal Regime

Mapping inclusive `[a, b]` to half-open `[a, b + 1)` relies on a **discrete lattice unit** (integers, milliseconds, minutes, frames, IPv4 addresses) having an exact immediate successor `b + 1`. Over **continuous real-valued topological intervals** mixing open `(a, b)`, closed `[a, b]`, and half-open `[a, b)` endpoints on IEEE-754 floats, adding `+1` (or `Number.EPSILON`) corrupts measure and interior points; continuous topological intervals instead require sweeping `(coord, boundaryOpennessTag)` pairs separating point singletons `[x, x]` from open interiors `(x, y)`.

## Offline Verification

```bash
node research/interventions/allen-half-open-sweep/check.mjs
node research/interventions/allen-half-open-sweep/analyze.mjs
```
