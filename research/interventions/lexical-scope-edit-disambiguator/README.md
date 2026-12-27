# Lexical-Scope Edit Disambiguator (`lexical-scope-edit-disambiguator`)

## 1. What failure did you observe, and where is the evidence?

At the trial baseline (`0d7a3570`), [`describeEditTarget`](../../../src/edit-target.mjs) returned line numbers for repeated matches in large files. The builder had to identify which function contained the intended match. The prose guard asked for unique surrounding lines without supplying them.

The runtime has since gained lexical windows. The study replays the earlier line-number control for the fixtures' exact repeated blocks. Its results compare the registered arms, so they do not measure the current runtime.

In our 90-cell prospective multi-turn repair trial across 10 12-file ESM repositories (`trials/multifile-enclosing-scope-anchor-windows/`), stock `PICK_ONE` line-number feedback scored only **`12/30 (40.0%)`** (`0/10` on `deepseek/deepseek-v4.1-flash-1214`, `4/10` on `mistralai/mistral-5-nano`, `8/10` on `tencent/hy4.1-flash`), burning **`2.00` post-ambiguity controller `read_file` calls** per episode and leaving **`13/30` episodes failing with `coupled_sibling_omitted`** (running out of turn/attention budget before repairing the coupled sibling ledger module) plus **`5/30` with `controller_edit_unresolved`**. Appending `EDIT_ANCHOR_GUARD_TEXT` prose (`edit-anchor-prose-guard`) produced zero lift (`11/30 = 36.7%`, `2.30` post-ambiguity controller reads).

## 2. Which concept might explain the failure?

- **Lexical Scope-Chain Dominance (Algol-60 Block Structure; Robert E. Tarjan, 1972/1974 Dominance Trees in Program Flowgraphs)** & **Literate Context Disambiguation (Donald E. Knuth, 1984, *The Computer Journal* 27(2):97–111, *"Literate Programming"*)**:
  - *Analogy:* Duplicate statement blocks inside a source module are indistinguishable by local token content and uninformative by raw line offset (`lines 58, 121, 184, 247, 310`), because the semantic identity of each locus is determined by its **dominating lexical declaration** (`export function reverseReturnedAchEntry(ctx, cmd)` vs. `export function originateCreditAchEntry(ctx, cmd)`).
  - *Hypothesis:* A nearby declaration and a unique slice of source can identify a match without another `read_file` call.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Trigger.** The trial starts after an ambiguous edit in a controller larger than 2,048 bytes.
- **Recorded treatment.** In [`disambiguator.mjs`](disambiguator.mjs), `replayTrialFeedback` scans backward from each of the first five matches to find a declaration. It widens unnumbered source excerpts to seek a unique search block, adds headers and line ranges, then truncates the combined text to the byte budget.
- **Replay finding.** All five complete blocks fit in seven fixtures. On `bo2-04`, `bo2-06` and `bo2-08`, repeated context forced longer excerpts. Only one, one and two complete blocks survived respectively. The original check counted the windows before truncation.
- **Correction for future use.** `formatFailedEditForArm` falls back to the historical line-number response when the full set would be truncated or a block is ambiguous. The scorecard covers the original treatment. The fallback has only been tested offline.
- **What stays fixed:** Model weights, pinned provider routes, temperature (`0.2`), reasoning effort (`low`), workspace files, tool definitions, and single-locus (`places.length === 1`) `describeEditTarget` behavior remain 100% unchanged.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Higher 1st-retry edit success rate, `>= 40%` reduction in post-ambiguity `read_file` round-trips on large multi-handler files, and significantly higher multi-file completion rates when turns saved on edit disambiguation allow the builder to finish coupled cross-file updates and test verification.
- **Limit.** Even five matches can exceed the byte budget. A target beyond the first five still requires a separate lookup.

---

## v2 Multi-File Runtime Transfer Gate

1. The research formatter models the multiple-match branch in [`src/edit-target.mjs`](../../../src/edit-target.mjs) at `0d7a3570`. The active control adds [`EDIT_ANCHOR_GUARD_TEXT`](../../../src/habit-guards.mjs) to the historical response.
2. The trigger uses the failed edit and file contents. It requires no model call or repository configuration.
3. Each of ten 12-file ESM workspaces pairs a controller of over 300 lines with a coupled ledger or accounting module. The recovery loop permits four turns with `read_file`, `grep_files`, `edit_file`, `run_tests` and `finish`.
4. [`check.mjs`](check.mjs) checks the delivered text, uniqueness of complete blocks and the three fallback cases. It also checks ten reference repairs and rejects all 40 mutants, including unrepaired controllers, wrong handlers, missing sibling fixes and edits to read-only tests.

---

## Prospective Trial Results (`trials/multifile-enclosing-scope-anchor-windows/`)

- **Pre-registered `planHash`:** `87559c979fb599023d5b9beae6eed47d1749dfa9f37c961be5fb81bbb40b9c05`
- **Design:** `3` arms × `10` 12-file ESM workspaces × `3` pinned OpenRouter endpoints = `90` multi-turn episodes (`effortOverride: "low"`, `maxTokens: 32768`, `temperature: 0.2`, `0/90` cutoffs, total trial spend **`$0.0313`** vs `$0.25` budget).

### Aggregate Arm Summary (`N = 30` episodes per arm)

| Arm | Pass Rate | Net vs Stock | Net vs Prose Guard | Post-Ambiguity Controller Reads | 1st-Retry Edit Success | Coupled Sibling Omitted | Unresolved Controller Edit | Total USD | Mean Latency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `stock-pick-one-line-numbers` (`primary[0]`) | `12/30` (`40.0%`) | baseline | `+1` | `2.00` / ep | `73.3%` | `13/30` | `5/30` | `$0.0147` | `12.18s` |
| `edit-anchor-prose-guard` (`habit-guards.mjs`) | `11/30` (`36.7%`) | `-1` | baseline | `2.30` / ep | `70.0%` | `14/30` | `5/30` | `$0.0082` | `6.78s` |
| **`lexical-scope-disambiguated-windows` (`primary[1]`)** | **`25/30` (`83.3%`)** | **`+13` (`+14/-1`)** | **`+14` (`+14/-0`)** | **`0.97` / ep (`-51.7%`)** | **`90.0%`** | **`4/30` (`-69.2%`)** | **`1/30` (`-80.0%`)** | **`$0.0085` (`-42.0%`)** | **`8.40s` (`-31.0%`)** |

### Per-Model Paired Scorecard & Promotion Decisions

| Model (Pinned Route) | `stock-pick-one-line-numbers` | `edit-anchor-prose-guard` | `lexical-scope-disambiguated-windows` | Primary Delta (`+G/-L`) | Active-Control Delta (`+G/-L`) | Post-Ambiguity Reads (`Stock -> Lex`) | 1st-Retry OK (`Stock -> Lex`) | Spend (`Stock -> Lex`) | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`FFFFFFFFFF`) | `0/10` (`FFFFFFFFFF`) | **`6/10` (`PPPFPFPFFP`)** | **`+6/-0` (`+60%`)** | **`+6/-0`** | `1.40 -> 0.90` (`-35.7%`) | `80% -> 90%` | `$0.0024 -> $0.0021` (`-12.9%`) | **`advance`** (`promising`) |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `4/10` (`PFPFFFPFFP`) | `4/10` (`FFFPPPPFFF`) | **`10/10` (`PPPPPPPPPP`)** | **`+6/-0` (`+60%`)** | **`+6/-0`** | `2.30 -> 0.60` (`-73.9%`) | `60% -> 100%` | `$0.0028 -> $0.0026` (`-7.4%`) | **`advance`** (`promising`) |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `8/10` (`PPPPFPFPPP`) | `7/10` (`PFFPPPPPFP`) | **`9/10` (`PPPPPPPPFP`)** | `+2/-1` (`+10%`) | `+2/-0` | `2.30 -> 1.40` (`-39.1%`) | `80% -> 80%` | `$0.0095 -> $0.0039` (`-59.4%`) | **`hold`** (baseline `8/10` near ceiling; `minNetGains=2`) |

### Key Mechanism Findings

The lexical arm recorded 29 controller reads across 30 episodes, compared with 60 for line numbers and 69 for prose. The grader recorded four missing sibling edits in the lexical arm and 13 with line numbers. All episodes started from the same ambiguous edit checkpoint for their task.

## Limitations & Next Steps

The controllers have five matches each and span 317–327 lines excluding the final empty split. The planned minimum of 345 lines was not met. The aggregate includes nine lexical episodes on fixtures where replay truncates the feedback. A fresh comparison would be needed to estimate the effect of using the fallback.

## Offline Reproduction & Verification

```bash
node research/interventions/lexical-scope-edit-disambiguator/check.mjs
node research/interventions/lexical-scope-edit-disambiguator/analyze.mjs
node research/trials/registry.mjs
```
