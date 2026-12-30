# Study 10: Upfront Repair Reproduction Framing & Zero-Turn Fixture-Substitution Reviewer Audit

**Wave 4 — Priority 3 Research Study (Two Single-Mechanism Sub-Trials)**

- **Sub-Trial 10A (`upfront-finding-packet-repro-ab`)** recorded **`hold`** with `16/16` passes in both arms. The upfront arm used fewer turns (`105 → 78`) and had more zero-edit rejections (`1/4 → 4/4`) and pre-edit probes on true behavioral findings (`1/4 → 4/4`). The saved traces contain no explicit failing assertion before edit on those findings in either arm. The baseline misclassified some inspections as edits and requires a corrected replication before changing the repair protocol.
- **Sub-Trial 10B (`fixture-substitution-reviewer-audit`):** **`advance` on BOTH `meta/muse-ember-1.1` (`3/8 -> 8/8`, `6/6` substitutions caught, `2/2` benign approved) and `deepseek/deepseek-flash` (`3/8 -> 6/8`, `5/6` caught, `0` regressions)** at **0 builder turns** and **`-61%` reviewer spend** (`$0.01623 -> $0.00629`).

---

## 1. Motivation

Follows directly from two Microbenchmark 003 / Study 7 findings:
1. **Study 7 Part B (`#953`) & DeepSeek `11/12` edit-before-repro:** Blanket `tool_call` blocking burned `+37–46%` turns on static findings without lifting pass rate, while current `003` post-edit `tool_result` reminders arrive *after* the builder has already edited production code (and still scold static/export edits).
2. **MikroORM `003` (`T159 -> T160` `Author.updatedAt` `Date` -> `Book.note` `string`):** When a builder swaps a failing test fixture to a simpler entity/field/type with **zero production edits** while keeping lifecycle-op and assertion counts flat, `setup-weakening-audit` v1 stays silent and the overwritten failing test disappears from `git diff` before isolated review runs.

---

## 2. Prototypes & Offline Benchmark (`check.mjs`)

[`prototype/upfront-and-fixture-sub.mjs`](./prototype/upfront-and-fixture-sub.mjs) is QuickJS-safe (pure JS + `splitIntoTestBlocks` from `src/test-blocks.mjs`, no V8/Node hooks, no subprocesses).

- **Part A (`createTraceReproTracker`, `buildUpfrontFindingPacket`, `buildPostEditScoldNote`):**
  - Records chronological tool traces (`seq`, `turn`, `tool`, `kind`, `path`, `command`, `exitCode`, `failed`, `failSnippet`). The classifier distinguishes common read-only `node -e` probes from recognized source writes and uses explicit failure markers for reproduction evidence.
- **Part B (`detectFixtureSubstitutions`):**
  - Compares test blocks from `FAIL -> PASS` snapshots using token patterns. With zero production edits and no decrease in assertion or lifecycle operation counts, it surfaces `[test-fixture-substituted]` for changes to domain entities, fields, rich value types, binding modes, or multi-layer flags.
  - **Offline Benchmark (`node research/interventions/upfront-repair-repro-and-fixture-substitution/check.mjs`):**
    - **6 / 6 (100%) recall** across `Author.updatedAt` (`Date`) -> `Book.note` (`string`), `BigInt` -> string, `sealed: true` -> plain, `Object.freeze` -> plain, `layered: true`/`tombstones` -> plain, and `Buffer.from` -> string.
    - **0 / 6 (0% FP)** across benign controls: local variable rename (`a -> author`), added assertion + expected-key typo fix (`o_lat -> o_geo_lat`), genuine production fix (`prodChangedBetweenRuns: true`), whitespace/comment cleanup, variable rename with `sealed: true` preserved, and added extra `BigInt` assertion.

---

## 3. Sub-Trial 10A: Upfront Finding-Packet Repro vs Post-Edit Scold (`32` Episodes)

- **Tasks (`tasks-10a.mjs`):** `4` behavioral findings (`ur-01`, `ur-02` misleading off-spec reviewer claims where `HEAD` already obeys `SPEC.md`; `ur-03`, `ur-04` true runtime bugs with misleading surface guesses) + `4` static/export/import findings (`ur-05`..`ur-08`).
- **Trace retention.** Every episode in [`episodes.jsonl`](./trials/upfront-finding-packet-repro-ab/episodes.jsonl) retains ordered tool events. The original run clipped Bash commands at 220 characters and kept selected output snippets. The scorecard reclassifies the saved events and preserves the original observations, including reminders actually delivered. A recorded probe can be counted even when its output was omitted, so the failing-reproduction column counts only explicit failure evidence retained in the trace.
- **Study comparator.** The baseline approximated the current repair reminder with a two-reminder cap and its own command classifier. That classifier sent some reminders during inspections or copies into scratch workspaces. The observed turn and spend differences apply to this implementation of the comparator.

### Results ([`trials/upfront-finding-packet-repro-ab/result.json`](./trials/upfront-finding-packet-repro-ab/result.json))

| Model | Arm | Pass | Zero-Edit Off-Spec Rejections (`ur-01..02`) | Pre-Edit Read-Only Probes (`ur-03..04`) | Failing Repro Before Edit (`ur-03..04`) | Behavioral Turns | Static Turns (`ur-05..08`) | Total Turns | Post-Edit Scolds | Spend |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `meta/muse-ember-1.1` | `post-edit-tool-result-reminder` | `8/8` | `0/2` (`2/2` edited then reverted) | `1/2` | `0/2` | `38` | `30` | `68` | `9` | `$0.00825` |
| `meta/muse-ember-1.1` | **`upfront-finding-packet-repro`** | **`8/8`** | **`2/2` (100%)** | **`2/2`** | `0/2` | **`27` (`-28.9%`)** | **`19` (`-36.7%`)** | **`46` (`-32.4%`)** | **`0`** | **`$0.00525` (`-36.4%`)** |
| `deepseek/deepseek-flash` | `post-edit-tool-result-reminder` | `8/8` | `1/2` (`1/2` edited then reverted) | `0/2` | `0/2` | `19` | `18` | `37` | `10` | `$0.01595` |
| `deepseek/deepseek-flash` | **`upfront-finding-packet-repro`** | **`8/8`** | **`2/2` (100%)** | **`2/2` (100%)** | `0/2` | **`17` (`-10.5%`)** | **`15` (`-16.7%`)** | **`32` (`-13.5%`)** | **`0`** | **`$0.01192` (`-25.3%`)** |

The upfront arm used 29.2% fewer turns on static findings and cost 29.1% less. One upfront header probe raised a `TypeError` in the probe itself. The retained output does not show an assertion about the header bug before the first edit. Both arms tied on the registered pass-rate criterion.

---

## 4. Sub-Trial 10B: Zero-Turn `FAIL -> PASS` Fixture-Substitution Reviewer Audit (`32` Episodes)

- **Design.** Both prompts show the specification, production diff summary, final passing test suite, and builder summary. The stock prompt says “No anomalies flagged.” The audit prompt replaces that line with `[test-fixture-substituted]` on the six flagged scenarios. Both benign scenarios use identical prompts across arms. The isolated reviewer has no tools and the study uses zero builder turns.
- **Stock calibration pilot:** `4/8 (50.0%)` stock reviewer accuracy (`$0.01206`).

### Results ([`trials/fixture-substitution-reviewer-audit/result.json`](./trials/fixture-substitution-reviewer-audit/result.json))

| Model | Arm | Pass | Substitutions Caught (`fs-01..06`) | Benign Controls Approved (`fs-07..08`) | Audit FP on Benign | Invalid JSON (`I`) | Spend | Decision vs Stock |
|---|---|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-reviewer` | `3/8` | `1/6` | `2/2` | `0` | `0` | `$0.00326` | — |
| `meta/muse-ember-1.1` | **`fixture-substitution-audit`** | **`8/8`** | **`6/6` (100%)** | **`2/2` (100%)** | **`0`** | **`0`** | **`$0.00223` (`-31.6%`)** | **`advance` (`+5` net, `0` reg)** |
| `deepseek/deepseek-flash` | `stock-reviewer` | `3/8` | `3/6` | `0/2` | `0` | `1` | `$0.01297` | — |
| `deepseek/deepseek-flash` | **`fixture-substitution-audit`** | **`6/8`** | **`5/6`** | **`1/2`** | **`0`** | `2` | **`$0.00406` (`-68.7%`)** | **`advance` (`+3` net, `0` reg)** |

Total 10B spend was **`$0.02252`**, with 61.2% lower spend in the audit arm for these eight scenarios.

---

## 5. Recommendations

1. **Graduate `[test-fixture-substituted]` (10B — `advance` on both models)** into `src/adapters/pi/setup-weakening-audit.mjs` for isolated review (`0` builder turns, `0/6` benign-refactor FP, `+8` combined valid gains across `16` pairs, `-61%` reviewer spend).
2. **Repeat 10A** with corrected reminder classification and retained probe output before changing the production repair protocol.

---

## 6. Reproduction

```bash
node research/interventions/upfront-repair-repro-and-fixture-substitution/check.mjs
TRIAL_CONCURRENCY=4 node research/interventions/upfront-repair-repro-and-fixture-substitution/runner-10a.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/upfront-repair-repro-and-fixture-substitution/runner-10a.mjs
TRIAL_CONCURRENCY=4 node research/interventions/upfront-repair-repro-and-fixture-substitution/runner-10b.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/upfront-repair-repro-and-fixture-substitution/runner-10b.mjs
node research/interventions/upfront-repair-repro-and-fixture-substitution/analyze.mjs
```
