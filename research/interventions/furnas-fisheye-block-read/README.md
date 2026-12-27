# Furnas Generalized Fisheye Block-Snapped File Reads

## 1. What failure did you observe, and where is the evidence?

Inspecting Modulator's shipped read-widening transform in `src/transforms/normalize-tool-input.mjs` (`widenSmallRead`, lines 189–256) and `src/edit-ergonomics.mjs` (`createSmallFileReadWidener`, lines 255–308) reveals a sharp cliff at `max_file_lines = 250`:

- When `knownFileLines <= 250`, `widenSmallRead` widens partial `read(offset, limit)` calls to the full file (`offset: 1, limit: knownFileLines`).
- When `knownFileLines > 250` (e.g., `380–440`-line domain service modules), `widenSmallRead` returns `{ changed: false }` and leaves partial `read_file(path, start, limit)` slices completely untouched.

When an agent follows a bug report, grep hit, or stack frame to the middle of a `~95`-line function inside a `420`-line module (e.g., `start: 118, limit: 65`), raw line-number slicing produces two compounding multi-turn failures:

1. **Mid-Function Guillotine Cuts:** The raw `[118..182]` window starts *inside* the function body — severing the enclosing function's signature defaults and `effectiveOpts` normalization block (`lines 96..117`) at the top AND severing its rolling-checksum / audit-record post-condition (`lines 183..192`) at the bottom.
2. **Out-of-Window Symbol Blindness:** The agent receives zero structural map of existing canonical domain helpers (`lines 21..46`) or paired dry-run/preview exports (`lines 380..402`) elsewhere in the `420`-line file, and the stock arm averaged `5.8` to `7.5` partial reads on that large file (`14.5` to `17.3` total `read_file` calls across the 11-file repository).

In our disjoint 2-task 11-file scratch calibration (`calib-bf1-royalty-split-engine`, `calib-bf1-cdn-bandwidth-overage`, `2/6 = 33.3%`, `0` cutoffs) and in the prospective 90-episode trial [`trials/multifile-fisheye-declaration-snapped-reads/`](trials/multifile-fisheye-declaration-snapped-reads/result.json), `stock-raw-line-window` passed **`11/30` (`36.7%`)** episodes (`2/10` on `deepseek/deepseek-v4.1-flash-1214`, `9/10` on `mistralai/mistral-5-nano`, `0/10` on `tencent/hy4.1-flash`), while naively adding `+35` symmetric raw lines (`symmetric-raw-line-padding`) **regressed pooled passes to `10/30` (`33.3%`)**.

## 2. Which concept might explain the failure?

- **George W. Furnas (1986),** *"Generalized fisheye views,"* *Proceedings of ACM CHI '86 Human Factors in Computing Systems*, pp. 16–23 — defines Degree-of-Interest $\text{DOI}(x \mid \text{focus}) = \text{API}(x) - D(x, \text{focus})$, showing that navigating large hierarchical artifacts requires pairing **intact local semantic detail** around the focus block with a **global high-API structural skeleton** (`top-level declarations`) of out-of-focus regions.

**Analogy vs. evidence:** Giving an agent `+35` extra lines around `[start .. end]` could help simply because more raw tokens are returned. To control the source-line budget, we include a `$0-LLM` active control (`symmetric-raw-line-padding`) that grants the **exact same `+35` source-line budget (`100` source lines total)** symmetrically (`-18` / `+17`) without declaration snapping or an out-of-window outline.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

All three arms execute inside isolated **11-file (552–564-line) JavaScript ESM repositories** (`src/app.mjs`, controller, background auditor worker, a `410–416`-line core service engine `src/services/*-engine.mjs`, policy, store model, audit adapter, 2 utilities, `src/index.mjs`, and `test/unit.test.mjs`), starting from the identical Turn-0 bug ticket, workspace listing, failing unit test, and stack-frame `read_file` request (`limit = 65` on `> 250`-line files; full-file widening on `<= 250`-line files matching `widenSmallRead`) across up to `6` live multi-turn tool-calling turns (`1..5` `<action>` blocks/turn: `list_files`, `read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`:

- **`stock-raw-line-window` (`primary[0]`):** Returns exact raw `[reqStart .. reqStart + 64]` (`65` lines) on `> 250`-line files.
- **`symmetric-raw-line-padding` (source-line-matched `$0-LLM` active control):** Expands `[reqStart .. reqEnd]` symmetrically by `+35` source lines (`-18` above, `+17` below = `100` source lines) without snapping to top-level declaration boundaries and without an out-of-window declaration index.
- **`furnas-fisheye-block-read` (`primary[1]`, `$0-LLM` deterministic host transform):** Uses the identical `<= +35` source-line budget (`<= 100` source lines) in `formatReadObservation` (`runtime.mjs`, lines 311–437) to:
  1. **Snap asymmetrically to the enclosing top-level declaration** (`export function` / `function` / `class` header and closing `}`), eliminating mid-function top/bottom guillotine cuts; and
  2. **Append a compressed `<= 12`-line out-of-window Fisheye declaration outline** (`[Fisheye declaration outline outside L101-197 of 427: L1-19: imports & module constants; L21-40: function computeCanonical...(...); ...; L385-402: export function preview...(store, req, opts = {})]`).

Everything else — task prompt, 11-file repository contents, tool set, model pins, turn cap, and multi-file behavioral integration grader — stays fixed.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Declaration-snapped fisheye reads reduce large-file pagination reads (`meanLargeFileReads`) and improve multi-turn completion rates over both `stock-raw-line-window` and `symmetric-raw-line-padding`.
- **Nearby reversal regimes (where it can cause harm):**
  1. **Repeated outline duplication across multi-read histories:** Re-appending the `12`-line `[Fisheye declaration outline]` on *every* subsequent partial read of the same unedited file (`5+` reads) duplicates `~60` lines of outline metadata in context, which could contribute to cutoffs. The trial did not vary outline repetition independently.
  2. **Monolithic single-function scripts (`> 250`-line function body) or minified bundles:** When an entire `400`-line file consists of one giant function, `+35` lines cannot reach both the header and closing brace, and zero sibling top-level declarations exist outside the function to populate the Fisheye index.

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/transforms/normalize-tool-input.mjs` -> complement `widenSmallRead` (lines 189–256, `knownFileLines <= 250`) and `src/edit-ergonomics.mjs` (`createSmallFileReadWidener`, lines 255–308) with a `$0-LLM` `snapLargeReadToDeclaration` transform on `knownFileLines > 250`, snapping `(offset, limit)` to enclosing top-level declaration boundaries (`<= +35` extra lines) and emitting the `<= 12`-line out-of-window declaration skeleton **once per `(filePath, fileSha)`** (suppressing duplicate outlines on repeat reads of the same revision).
2. **100% Repo-Agnostic Observable Trigger:** Standard `read` / `read_file(path, offset, limit)` calls on any non-minified source file with `knownFileLines > 250` where `limit < knownFileLines`.
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 11-file (552–564-line) JavaScript ESM repositories** (`90` live multi-turn tool-calling episodes).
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

### What the comparison measures

Fisheye passed 15/30 tasks, compared with 11/30 for stock and 10/30 for padded reads. The plan calls the padded control token-matched. Both expanded arms allow up to 100 source lines, but Fisheye adds up to 12 outline entries and framing. The initial Fisheye prompts are 983–1,027 characters longer than the padded prompts. The comparison measures snapping and the extra outline together. It cannot isolate the effect of token count.

On Mistral, Fisheye reduced mean large-file reads from 6.4 to 3.9 and cost per pass from $0.001342 to $0.001140. The gain from 9/10 to 10/10 fell one task short of the registered two-task threshold.

On DeepSeek, turn exhaustions fell from five to zero and cutoffs rose from three to six. Repeated outlines may contribute to cutoffs, but the logs lack per-read traces and the trial had no deduplication arm. A follow-up could emit the outline once per file revision and measure both outcomes.

---

## Limitations & Next Steps

The ten initial workspaces contain 552–564 lines across 11 files, counting non-trailing lines in each file, with 410–416 lines in the engine. These measured sizes supersede the plan estimates. Each task ran once per arm and route, with a six-turn cap.

All 36 finished episodes passed the original grader. That grader could accept missing audit events or a removed sibling export. The offline grader now compares audit events with the reference run and checks the names and types of the initial engine exports. The observations contain no final workspaces, so the historical passes cannot be regraded. All three routes remain on hold.

## Offline Reproduction

```bash
node research/interventions/furnas-fisheye-block-read/check.mjs
node research/interventions/furnas-fisheye-block-read/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
