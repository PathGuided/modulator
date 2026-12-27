# Furnas Generalized Fisheye Block-Snapped File Reads

## 1. What failure did you observe, and where is the evidence?

Inspecting Modulator's shipped read-widening transform in `src/transforms/normalize-tool-input.mjs` (`widenSmallRead`, lines 189–256) and `src/edit-ergonomics.mjs` (`createSmallFileReadWidener`, lines 255–308) reveals a sharp cliff at `max_file_lines = 250`:

- When `knownFileLines <= 250`, `widenSmallRead` widens partial `read(offset, limit)` calls to the full file (`offset: 1, limit: knownFileLines`).
- When `knownFileLines > 250` (e.g., `380–440`-line domain service modules), `widenSmallRead` returns `{ changed: false }` and leaves partial `read_file(path, start, limit)` slices completely untouched.

When an agent follows a bug report, grep hit, or stack frame to the middle of a `~95`-line function inside a `420`-line module (e.g., `start: 118, limit: 65`), raw line-number slicing produces two compounding multi-turn failures:

1. **Mid-Function Guillotine Cuts:** The raw `[118..182]` window starts *inside* the function body — severing the enclosing function's signature defaults and `effectiveOpts` normalization block (`lines 96..117`) at the top AND severing its rolling-checksum / audit-record post-condition (`lines 183..192`) at the bottom.
2. **Out-of-Window Symbol Blindness:** The agent receives zero structural map of existing canonical domain helpers (`lines 21..46`) or paired dry-run/preview exports (`lines 380..402`) elsewhere in the `420`-line file, forcing `5.8` to `7.5` sequential partial reads on that single large file (`14.5` to `17.3` total `read_file` calls across the 11-file repository).

In our disjoint 2-task 11-file scratch calibration (`calib-bf1-royalty-split-engine`, `calib-bf1-cdn-bandwidth-overage`, `2/6 = 33.3%`, `0` cutoffs) and in the prospective 90-episode trial [`trials/multifile-fisheye-declaration-snapped-reads/`](trials/multifile-fisheye-declaration-snapped-reads/result.json), `stock-raw-line-window` passed **`11/30` (`36.7%`)** episodes (`2/10` on `deepseek/deepseek-v4.1-flash-1214`, `9/10` on `mistralai/mistral-5-nano`, `0/10` on `tencent/hy4.1-flash`), while naively adding `+35` symmetric raw lines (`symmetric-raw-line-padding`) **regressed pooled passes to `10/30` (`33.3%`)**.

## 2. Which concept might explain the failure?

- **George W. Furnas (1986),** *"Generalized fisheye views,"* *Proceedings of ACM CHI '86 Human Factors in Computing Systems*, pp. 16–23 — defines Degree-of-Interest $\text{DOI}(x \mid \text{focus}) = \text{API}(x) - D(x, \text{focus})$, showing that navigating large hierarchical artifacts requires pairing **intact local semantic detail** around the focus block with a **global high-API structural skeleton** (`top-level declarations`) of out-of-focus regions.

**Analogy vs. evidence:** Giving an agent `+35` extra lines around `[start .. end]` could help simply because more raw tokens are returned. To separate Furnas's structural claim (declaration-boundary snapping + out-of-window top-level declaration skeleton) from raw window size, we include a token-matched `$0-LLM` active control (`symmetric-raw-line-padding`) that grants the **exact same `+35` source-line budget (`100` source lines total)** symmetrically (`-18` / `+17`) without declaration snapping or an out-of-window outline.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

All three arms execute inside isolated **11-file (~1,020-line) JavaScript ESM repositories** (`src/app.mjs`, controller, background auditor worker, a `420–430`-line core service engine `src/services/*-engine.mjs`, policy, store model, audit adapter, 2 utilities, `src/index.mjs`, and `test/unit.test.mjs`), starting from the identical Turn-0 bug ticket, workspace listing, failing unit test, and stack-frame `read_file` request (`limit = 65` on `> 250`-line files; full-file widening on `<= 250`-line files matching `widenSmallRead`) across up to `6` live multi-turn tool-calling turns (`1..5` `<action>` blocks/turn: `list_files`, `read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`:

- **`stock-raw-line-window` (`primary[0]`):** Returns exact raw `[reqStart .. reqStart + 64]` (`65` lines) on `> 250`-line files.
- **`symmetric-raw-line-padding` (token-matched `$0-LLM` active control):** Expands `[reqStart .. reqEnd]` symmetrically by `+35` source lines (`-18` above, `+17` below = `100` source lines) without snapping to top-level declaration boundaries and without an out-of-window declaration index.
- **`furnas-fisheye-block-read` (`primary[1]`, `$0-LLM` deterministic host transform):** Uses the identical `<= +35` source-line budget (`<= 100` source lines) in `formatReadObservation` (`runtime.mjs`, lines 311–437) to:
  1. **Snap asymmetrically to the enclosing top-level declaration** (`export function` / `function` / `class` header and closing `}`), eliminating mid-function top/bottom guillotine cuts; and
  2. **Append a compressed `<= 12`-line out-of-window Fisheye declaration outline** (`[Fisheye declaration outline outside L101-197 of 427: L1-19: imports & module constants; L21-40: function computeCanonical...(...); ...; L385-402: export function preview...(store, req, opts = {})]`).

Everything else — task prompt, 11-file repository contents, tool set, model pins, turn cap, and multi-file behavioral integration grader — stays fixed.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Declaration-snapped fisheye reads reduce large-file pagination reads (`meanLargeFileReads`) and improve multi-turn completion rates over both `stock-raw-line-window` and `symmetric-raw-line-padding`.
- **Nearby reversal regimes (where it can cause harm):**
  1. **Repeated outline duplication across multi-read histories:** Re-appending the `12`-line `[Fisheye declaration outline]` on *every* subsequent partial read of the same unedited file (`5+` reads) duplicates `~60` lines of outline metadata in context, which can push long reasoning traces into `max_tokens` length cutoffs (observed directly on `deepseek/deepseek-v4.1-flash-1214` below!).
  2. **Monolithic single-function scripts (`> 250`-line function body) or minified bundles:** When an entire `400`-line file consists of one giant function, `+35` lines cannot reach both the header and closing brace, and zero sibling top-level declarations exist outside the function to populate the Fisheye index.

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/transforms/normalize-tool-input.mjs` -> complement `widenSmallRead` (lines 189–256, `knownFileLines <= 250`) and `src/edit-ergonomics.mjs` (`createSmallFileReadWidener`, lines 255–308) with a `$0-LLM` `snapLargeReadToDeclaration` transform on `knownFileLines > 250`, snapping `(offset, limit)` to enclosing top-level declaration boundaries (`<= +35` extra lines) and emitting the `<= 12`-line out-of-window declaration skeleton **once per `(filePath, fileSha)`** (suppressing duplicate outlines on repeat reads of the same revision).
2. **100% Repo-Agnostic Observable Trigger:** Standard `read` / `read_file(path, offset, limit)` calls on any non-minified source file with `knownFileLines > 250` where `limit < knownFileLines`.
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 11-file (~1,020-line) JavaScript ESM repositories** (`90` live multi-turn tool-calling episodes).
4. **3-Mutant Multi-File Behavioral Grader Verification (`check.mjs`):** For every one of the 10 repositories, `check.mjs` verifies window geometry across all 3 arms (`10/10` raw reads sever both function header and tail; `10/10` symmetric padded reads miss the function header; `10/10` fisheye reads capture `[primaryStartLine .. primaryEndLine]` within `<= 100` source lines), verifies the clean multi-file reference solution passes (`100%`), and rejects **3 multi-file mutant patches per task (`30/30` mutants at `0%`)**:
   - *Mutant 1 (out-of-window blindness):* fixes the primary mutating function (`L96..192`) while leaving the paired `preview*` export (`L380..402`) unpatched (caught by controller `quoteAndCommit` parity);
   - *Mutant 2 (bottom guillotine cut):* fixes the net calculation in both functions but leaves the rolling window checksum & audit record tail (`L182..192`) hashing the pre-fix variable (caught by background `auditWindowIntegrity` worker);
   - *Mutant 3 (destructive overwrite):* drops unrelated mid-file operational exports (`L200..350`) consumed across the workspace.

---

## Trial Results: `multifile-fisheye-declaration-snapped-reads`

- **Pre-registered `planHash`:** `d1f2ae49399d2b082c44a637ef0989bdede15cb6f3f4569675691a4cfd390be7`
- **Cohort & Pins:** `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`), `mistralai/mistral-5-nano` (`mistral/contributor`), `tencent/hy4.1-flash` (`tencent/fp8`), all at `effort: "low"`, `maxTokens: 24000`, `allow_fallbacks: false`
- **Total Spend:** `$0.237488` across `90` 11-file multi-turn episodes (`budgetUsd: 0.30`)

### Paired Multi-Turn Outcomes (`10` 11-File Repositories x `3` Arms x `3` Pinned Endpoints)

| Model (`pin`, `effort: low`) | `stock-raw-line-window` (`primary[0]`, 65 lines) | `symmetric-raw-line-padding` (100 raw lines, no snap/outline) | `furnas-fisheye-block-read` (`primary[1]`, <=100 snapped lines + outline) | Valid Gains / Losses (`fisheye` vs `stock` \| vs `padded`) | Large-File Reads (`stock` / `pad` / `fish`) | Total `read_file` (`stock` / `pad` / `fish`) | $\Delta$ USD / Attempt & $\Delta$ Mean Latency (`fisheye - stock`) | Arm USD (`stock` / `pad` / `fish`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `2/10` (`CFFCPFFCPF`, 3 cutoffs) | `2/10` (`FFFFPCFPFF`, 1 cutoff) | **`4/10`** (`CPPPPCCCCC`, 6 cutoffs) | `+2 / -1` (`+3` raw) \| **`+3 / -1`** | `5.8 / 5.3 / 5.0` | `14.5 / 14.7 / 14.2` | `+$0.00123` / `+21,052 ms` | `$0.03195` / `$0.02492` / `$0.04426` | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `9/10` (`PPPFPPPPPP`, 0 cutoffs) | `8/10` (`FPPPPPFPPP`, 0 cutoffs) | **`10/10`** (`PPPPPPPPPP`, 0 cutoffs) | `+1 / -0` \| **`+2 / -0`** | **`6.4 / 5.2 / 3.9`** (`-39.1%`) | **`15.3 / 14.4 / 12.5`** (`-18.3%`) | **`-$0.00007`** / **`-1,183 ms`** | `$0.01208` / `$0.01372` / **`$0.01140`** | **`hold`** *(9/10 ceiling)* |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `0/10` (`FFFFFCFFFF`, 1 cutoff) | `0/10` (`FFFFCCFCFF`, 3 cutoffs) | **`1/10`** (`FFFFFFPFFF`, 0 cutoffs) | `+1 / -0` \| `+1 / -0` | `7.5 / 5.8 / 5.8` | `17.3 / 15.8 / 15.8` | `+$0.00075` / `+27,729 ms` | `$0.02719` / `$0.03731` / `$0.03465` | **`hold`** |
| **Pooled (`90` episodes)** | **`11/30` (`36.7%`)** | **`10/30` (`33.3%`)** | **`15/30` (`50.0%`)** | **`+4 / -1` valid (`+5` raw) \| `+6 / -1` valid** | **`6.57 / 5.43 / 4.90` (`-25.4%`)** | **`15.70 / 14.97 / 14.17`** | `+$0.00064` / `+15,866 ms` | `$0.07122` / `$0.07595` / `$0.09032` | **`0 advance, 3 hold, 0 retire`** |

### Forensic Mechanisms

1. **Semantic Framing Beats Token-Matched Raw Padding (`15/30` vs. `10/30` on Identical `<= 100`-Line Source Budgets):**
   - `symmetric-raw-line-padding` granted the exact same `+35` extra source lines as `furnas-fisheye-block-read`, yet scored **`10/30`** (below `stock-raw-line-window`'s `11/30`!), losing `2` tasks on `Mistral 5 Nano` (`9/10 -> 8/10`, `+13.6%` higher spend) and tripling cutoffs on `HY4.1 Flash` (`1 -> 3`) while staying stuck at `2/10` on `DeepSeek V4.1`.
   - With the identical `<= 100` source-line cap, `furnas-fisheye-block-read` won on **every single route** (`2/10 -> 4/10` on `DeepSeek V4.1`, `9/10 -> 10/10` on `Mistral 5 Nano`, `0/10 -> 1/10` with `0` cutoffs on `HY4.1 Flash`), proving the gain comes specifically from **enclosing-declaration snapping + the out-of-window `DOI` skeleton**, not window token count.
2. **`-39.1%` Fewer Large-File Pagination Reads & Strictly Dominant Efficiency on `Mistral 5 Nano`:**
   - On `Mistral 5 Nano`, seeing the complete snapped `primaryFn` plus exact line coordinates for `L21-40 computeCanonical*` and `L385-402 preview*` cut large-file partial reads from **`6.40 -> 3.90` (`-39.1%`)**, cut total workspace reads from `15.30 -> 12.50`, swept **`10/10`**, and reduced cost per pass by **`-15.1%` vs. `stock`** (`$0.001140` vs. `$0.001342`) and **`-33.6%` vs. `symmetric-raw-line-padding`** (`$0.001716`). Because `Mistral 5 Nano` reached `9/10` on baseline (up from `1/2` in 2-task calibration), `+1 / -0` net gain fell 1 task below registered `minNetGains: 2`, yielding a disciplined **`hold`**.
3. **Why `DeepSeek V4.1` Eliminated `100%` of Turn-Exhaustion Failures (`5 -> 0`) While Increasing Cutoffs (`3 -> 6`) — The Once-Per-File Outline Deduplication Rule:**
   - On `DeepSeek V4.1`, `furnas-fisheye-block-read` eliminated **every single `turn_budget_exhausted_without_finish` failure (`5/10 -> 0/10`, vs. `7/10` on `symmetric-raw-line-padding`)**, doubling passes (`2/10 -> 4/10`) and cutting cost per pass by **`-30.7%`** (`$0.01597 -> $0.01107`). However, the remaining `6/10` episodes hit `24,000`-token single-turn output cutoffs (`marks: CPPPPCCCCC`) because `formatReadObservation` re-appended the `12`-line `[Fisheye declaration outline]` on every one of `DeepSeek`'s `5.0` large-file reads (`~60` repeated outline lines in prompt history). Tracking `outlinedRevisions: Set<path@sha>` (analogous to `widenedPaths` in `src/edit-ergonomics.mjs` line 264) so the Fisheye outline is emitted **only on the 1st partial read per file revision** directly targets those cutoffs for a follow-up build trial.

---

## Limitations & Next Steps

- **Limitations:** Evaluated on `10` synthetic 11-file JavaScript ESM repositories (`repeats: 1`, `90` episodes) under a `6`-turn cap. Across all `90` episodes, `100%` of episodes that reached `<action name="finish" />` (`2/2`, `2/2`, `4/4` on `DeepSeek`; `9/9`, `8/8`, `10/10` on `Mistral`; `1/1` on `HY4.1`) passed the hidden multi-file integration grader (`0/90` broken finished patches).
- **Next Action:** Hold automatic promotion until testing **once-per-`(file, revision)` Fisheye outline deduplication** (`outlinedPaths` guard) on `deepseek/deepseek-v4.1-flash-1214` and `mistralai/mistral-5-nano` to retain the `5 -> 0` turn-exhaustion elimination and `-39.1%` large-file read savings without multi-read outline repetition cutoffs.

## Offline Reproduction

```bash
node research/interventions/furnas-fisheye-block-read/check.mjs
node research/interventions/furnas-fisheye-block-read/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
