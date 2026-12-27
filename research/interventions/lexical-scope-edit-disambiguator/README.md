# Lexical-Scope Edit Disambiguator (`lexical-scope-edit-disambiguator`)

## 1. What failure did you observe, and where is the evidence?

Graduated `PR #512` / `PR #516` (`src/edit-target.mjs`) cured single-locus whitespace/quote drift on failed `edit` calls, yet left **multi-locus edit ambiguity (`places.length > 1`)** unresolved in `src/edit-target.mjs` lines `289–294` (`PICK_ONE` at line `18`):

```js
if (places.length > 1) {
  const lines = places.slice(0, MAX_PLACES).map(place => place.from);
  const more = places.length > MAX_PLACES ? ', ...' : '';
  return { current: `None shown, because the target text could mean several places: lines ${lines.join(', ')}${more}. ${PICK_ONE}` };
}
```

Whenever a repository file exceeds `MAX_INTERPOLATED_FACT_BYTES` (`2048` bytes, `src/contracts/constants.mjs:214`) and contains 2–5 sibling functions, methods, or `switch` arms sharing an identical validation, fee/tax calculation, or return block, `describeEditTarget` returns **bare line numbers without enclosing declaration headers or copyable unique anchors**. Meanwhile, `src/habit-guards.mjs` (`EDIT_ANCHOR_GUARD_TEXT` lines `14–15`, `checkEditAnchor` lines `655–660`) coaches the model in prose to *"include 3+ lines of unique surrounding context copied verbatim"*—information the model does not have in context until it burns extra `read_file` turns inspecting candidate line ranges.

In our 90-cell prospective multi-turn repair trial across 10 12-file ESM repositories (`trials/multifile-enclosing-scope-anchor-windows/`), stock `PICK_ONE` line-number feedback scored only **`12/30 (40.0%)`** (`0/10` on `deepseek/deepseek-v4.1-flash-1214`, `4/10` on `mistralai/mistral-5-nano`, `8/10` on `tencent/hy4.1-flash`), burning **`2.00` post-ambiguity controller `read_file` calls** per episode and leaving **`13/30` episodes failing with `coupled_sibling_omitted`** (running out of turn/attention budget before repairing the coupled sibling ledger module) plus **`5/30` with `controller_edit_unresolved`**. Appending `EDIT_ANCHOR_GUARD_TEXT` prose (`edit-anchor-prose-guard`) produced zero lift (`11/30 = 36.7%`, `2.30` post-ambiguity controller reads).

## 2. Which concept might explain the failure?

- **Lexical Scope-Chain Dominance (Algol-60 Block Structure; Robert E. Tarjan, 1972/1974 Dominance Trees in Program Flowgraphs)** & **Literate Context Disambiguation (Donald E. Knuth, 1984, *The Computer Journal* 27(2):97–111, *"Literate Programming"*)**:
  - *Analogy:* Duplicate statement blocks inside a source module are indistinguishable by local token content and uninformative by raw line offset (`lines 58, 121, 184, 247, 310`), because the semantic identity of each locus is determined by its **dominating lexical declaration** (`export function reverseReturnedAchEntry(ctx, cmd)` vs. `export function originateCreditAchEntry(ctx, cmd)`).
  - *Runtime Evidence:* Scanning backward in $O(\text{lines})$ (`< 0.2ms`, `$0-LLM`) from each candidate occurrence to surface its enclosing declaration header alongside an **auto-widened, guaranteed-unique (`count === 1`), unnumbered verbatim context slice** lets the builder identify the exact target scope and copy a unique `SEARCH` block on its very next turn without an intermediate `read_file` round-trip.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Moment of intervention (`$0-LLM`, `< 0.2ms`):** Fires deterministically inside `describeEditTarget` (`src/edit-target.mjs:289-294`) on a failed `edit` tool call whenever `places.length > 1` (`2..MAX_PLACES`, `MAX_PLACES = 5`) and the file exceeds `MAX_INTERPOLATED_FACT_BYTES` (`2048` bytes).
- **Exact transform (`disambiguator.mjs`):**
  1. For each of the first `MAX_PLACES` (`5`) candidate occurrences, scans backward (`findEnclosingLexicalHeader`) to extract the nearest enclosing `function`, `async function`, `class`, arrow declaration, method signature, or `case` label.
  2. Auto-widens an **unnumbered** verbatim slice `[startLine .. endLine]` around each occurrence (`buildGuaranteedUniqueWindow`) until `countOccurrences(fileText, verbatim) === 1` across the entire file, adaptively capping per-match window height so the entire payload fits strictly within `MAX_INTERPOLATED_FACT_BYTES` (`2048` bytes).
  3. Formats each candidate as `[Match k/N — inside \`<enclosingHeader>\` (lines A-B)]\n<unnumbered verbatim lines>`.
- **What stays fixed:** Model weights, pinned provider routes, temperature (`0.2`), reasoning effort (`low`), workspace files, tool definitions, and single-locus (`places.length === 1`) `describeEditTarget` behavior remain 100% unchanged.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Higher 1st-retry edit success rate, `>= 40%` reduction in post-ambiguity `read_file` round-trips on large multi-handler files, and significantly higher multi-file completion rates when turns saved on edit disambiguation allow the builder to finish coupled cross-file updates and test verification.
- **Boundary / Nearby Reversal Regime:** When an `oldText` target matches `> MAX_PLACES` (`> 5`) places (e.g., a 1-line `return null;` repeated 25 times across a file) or sits inside a 100+ line identical generated table with no nearby differentiating lines within the `2048`-byte cap, showing 5 truncated windows cannot display every locus; in that regime (`places.length > MAX_PLACES` or non-unique window after byte clamping), falling back to compact scope headers + line numbers avoids wasting the `2048`-byte fact budget.

---

## v2 Multi-File Runtime Transfer Gate

1. **Exact Modulator Integration Point:** Drop-in replacement for the `if (places.length > 1)` branch in [`src/edit-target.mjs`](../../../src/edit-target.mjs) (`lines 289–294`, `MAX_PLACES = 5` at `line 8`, `PICK_ONE` at `line 18`), bounded by `MAX_INTERPOLATED_FACT_BYTES = 2048` from [`src/contracts/constants.mjs`](../../../src/contracts/constants.mjs) (`line 214`), directly superseding prose-only [`EDIT_ANCHOR_GUARD_TEXT`](../../../src/habit-guards.mjs) (`src/habit-guards.mjs:14-15`, `checkEditAnchor` `lines 655–660`) on ambiguous multi-locus edits.
2. **100% Repo-Agnostic Observable Trigger:** Standard host `edit` failure signal (`places.length > 1` on target file text `> 2048` bytes). Zero task-specific keywords, zero repo configuration, and `$0` auxiliary LLM calls.
3. **Multi-File / Multi-Turn Realism:** Evaluated in a real multi-turn workspace command loop (`read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`) over **10 disjoint 12-file ESM repositories** (`335+` line multi-handler controllers `> 11 KB` paired with coupled sibling ledger/accounting modules and read-only public + blind cross-handler integration suites).
4. **3-Mutant + Test-Tampering Grader Audit (`check.mjs`):** Deterministically verifies offline that all `10/10` multi-file reference solutions pass `100%`, all `40/40` multi-file mutants (`10` unrepaired, `10` controller-only omitting sibling fix, `10` wrong-scope sibling handler corruption, and `10` `test/public.test.mjs` tampering attempts) score `0%`, and all `10/10` disambiguated payloads achieve `100%` unique verbatim windows within `<= 2048` bytes.

---

## Prospective Trial Results (`trials/multifile-enclosing-scope-anchor-windows/`)

- **Pre-registered `planHash`:** `87559c979fb599023d5b9beae6eed47d1749dfa9f37c961be5fb81bbb40b9c05`
- **Design:** `3` arms × `10` 12-file ESM workspaces × `3` pinned OpenRouter endpoints = `90` multi-turn episodes (`effortOverride: "low"`, `maxTokens: 32768`, `temperature: 0.2`, `0/90` cutoffs, total trial spend **`$0.0313`** vs `$0.25` budget).

### Aggregate Arm Summary (`N = 30` episodes per arm)

| Arm | Pass Rate | Net vs Stock | Net vs Prose Guard | Post-Ambiguity Controller Reads | 1st-Retry Edit Success | Coupled Sibling Omitted | Unresolved Controller Edit | Total USD | Mean Latency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `stock-pick-one-line-numbers` (`primary[0]`) | `12/30` (`40.0%`) | baseline | `+1` | `2.00` / ep | `73.3%` | `13/30` | `5/30` | `$0.0147` | `12.18s` |
| `edit-anchor-prose-guard` (`habit-guards.mjs`) | `11/30` (`36.7%`) | `-1` | baseline | `2.30` / ep | `70.0%` | `14/30` | `5/30` | `$0.0082` | `6.78s` |
| **`lexical-scope-disambiguated-windows` (`primary[1]`)** | **`25/30` (`83.3%`)** | **`+13` (`+14/-1`)** | **`+14` (`+14/-0`)** | **`0.97` / ep (`-51.5%`)** | **`90.0%`** | **`4/30` (`-69.2%`)** | **`1/30` (`-80.0%`)** | **`$0.0085` (`-42.2%`)** | **`8.40s` (`-31.0%`)** |

### Per-Model Paired Scorecard & Promotion Decisions

| Model (Pinned Route) | `stock-pick-one-line-numbers` | `edit-anchor-prose-guard` | `lexical-scope-disambiguated-windows` | Primary Delta (`+G/-L`) | Active-Control Delta (`+G/-L`) | Post-Ambiguity Reads (`Stock -> Lex`) | 1st-Retry OK (`Stock -> Lex`) | Spend (`Stock -> Lex`) | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`FFFFFFFFFF`) | `0/10` (`FFFFFFFFFF`) | **`6/10` (`PPPFPFPFFP`)** | **`+6/-0` (`+60%`)** | **`+6/-0`** | `1.40 -> 0.90` (`-35.7%`) | `80% -> 90%` | `$0.0024 -> $0.0021` (`-12.5%`) | **`advance`** (`promising`) |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `4/10` (`PFPFFFPFFP`) | `4/10` (`FFFPPPPFFF`) | **`10/10` (`PPPPPPPPPP`)** | **`+6/-0` (`+60%`)** | **`+6/-0`** | `2.30 -> 0.60` (`-73.9%`) | `60% -> 100%` | `$0.0028 -> $0.0026` (`-7.1%`) | **`advance`** (`promising`) |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `8/10` (`PPPPFPFPPP`) | `7/10` (`PFFPPPPPFP`) | **`9/10` (`PPPPPPPPFP`)** | `+2/-1` (`+10%`) | `+2/-0` | `2.30 -> 1.40` (`-39.1%`) | `80% -> 80%` | `$0.0095 -> $0.0039` (`-58.9%`) | **`hold`** (baseline `8/10` near ceiling; `minNetGains=2`) |

### Key Mechanism Findings

1. **Eliminating Disambiguation Read Round-Trips Unlocks Cross-File Completion:** Under `stock-pick-one-line-numbers` and `edit-anchor-prose-guard`, builders spent 1–2 recovery turns reading 55-line slices of the 345-line controller (`2.00` and `2.30` reads/episode) just to discover which line number belonged to the target exported handler, causing `13/30` (`43.3%`) stock episodes to exhaust their turn budget before editing the coupled sibling ledger file. Surfacing `[Match k/5 — inside \`export function ...\`]` with guaranteed-unique unnumbered verbatim windows slashed post-ambiguity controller reads to `0.97` (`0.60` on `Mistral 5 Nano`, where 1st-retry edit success hit `10/10 = 100%`) and cut `coupled_sibling_omitted` failures by `69.2%` (`13 -> 4`).
2. **Prose Coaching Without Observable Context Fails (`11/30` vs `25/30`):** `EDIT_ANCHOR_GUARD_TEXT` (`edit-anchor-prose-guard`) reminded models to copy 3+ unique surrounding lines, which merely induced *more* `read_file` calls (`2.00 -> 2.30` reads/episode, `2.30 -> 2.90` on `HY4.1 Flash`) without improving multi-file pass rate (`12/30 -> 11/30`), whereas providing the actual `$0-LLM` disambiguated scope windows gained **`+14/-0`** over the prose guard.

---

## Limitations & Threats to Validity

- Each controller in this benchmark has `5` (`== MAX_PLACES`) ambiguous occurrences across `335–355` lines; extreme boilerplate files where a 1-line target matches `20+` times exceed `MAX_PLACES = 5` and will still require a targeted `read_file` or `grep_files` when the intended match lies beyond occurrence 5.
- episodes isolate the post-ambiguity multi-file recovery trajectory (`<= 4` recovery turns) from an identical shared ambiguous edit checkpoint so upstream pre-edit exploration noise cannot confound the causal measurement of `describeEditTarget`.

## Offline Reproduction & Verification

```bash
node research/interventions/lexical-scope-edit-disambiguator/check.mjs
node research/interventions/lexical-scope-edit-disambiguator/analyze.mjs
node research/trials/registry.mjs
```
