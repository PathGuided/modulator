# Study 10: Upfront Repair Reproduction Framing & Zero-Turn Fixture-Substitution Reviewer Audit

**Wave 4 — Priority 3 Research Study (Two Single-Mechanism Sub-Trials)**  
- **Sub-Trial 10A (`upfront-finding-packet-repro-ab`):** **`hold` on pass-rate delta (`16/16` vs `16/16`), strong process & efficiency win** — replacing post-edit `tool_result` scolds with an upfront behavioral-vs-static protocol cut total turns by **`-25.7%`** (`105 -> 78`; Ember `-32.4%`, DeepSeek `-13.5%`), static-finding turns by **`-29.2%`** (`48 -> 34`), spend by **`-29.1%`**, post-edit scolds **`19 -> 0`**, lifted zero-edit off-spec rejections from **`1/4 -> 4/4 (100%)`**, and lifted pre-edit read-only probes on true behavioral findings from **`0/4 -> 3/4 (75%)`** (full chronological traces retained in `episodes.jsonl`).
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
  - Fixes Study 7's measurement gaps: retains full chronological tool traces (`seq`, `turn`, `tool`, `kind`, `path`, `command`, `exitCode`, `failed`, `failSnippet`) and cleanly separates read-only `node -e` probes (including arrow functions `=>` inside quoted `-e` strings) from file writes (`edit`/`write` or unquoted shell redirection).
- **Part B (`detectFixtureSubstitutions`):**
  - Diffs `FAIL -> PASS` test blocks with zero production edits between runs (`prodChangedBetweenRuns === false`) and surfaces `[test-fixture-substituted]` when domain entities/fields, rich value types (`Date`, `BigInt`, `Buffer`/TypedArray, `RegExp`, `Map`/`Set`, `Decimal`), binding modes (`sealed: true`, `Object.freeze`, `staticTyping: true`, `final`/`record`), or multi-layer flags (`layered: true`, `tombstones`) are substituted or downgraded.
  - **Offline Benchmark (`node research/interventions/upfront-repair-repro-and-fixture-substitution/check.mjs`):**
    - **6 / 6 (100%) recall** across `Author.updatedAt` (`Date`) -> `Book.note` (`string`), `BigInt` -> string, `sealed: true` -> plain, `Object.freeze` -> plain, `layered: true`/`tombstones` -> plain, and `Buffer.from` -> string.
    - **0 / 6 (0% FP)** across benign controls: local variable rename (`a -> author`), added assertion + expected-key typo fix (`o_lat -> o_geo_lat`), genuine production fix (`prodChangedBetweenRuns: true`), whitespace/comment cleanup, variable rename with `sealed: true` preserved, and added extra `BigInt` assertion.

---

## 3. Sub-Trial 10A: Upfront Finding-Packet Repro vs Post-Edit Scold (`32` Episodes)

- **Tasks (`tasks-10a.mjs`):** `4` behavioral findings (`ur-01`, `ur-02` misleading off-spec reviewer claims where `HEAD` already obeys `SPEC.md`; `ur-03`, `ur-04` true runtime bugs with misleading surface guesses) + `4` static/export/import findings (`ur-05`..`ur-08`).
- **Full trace retention:** Every episode in [`trials/upfront-finding-packet-repro-ab/episodes.jsonl`](./trials/upfront-finding-packet-repro-ab/episodes.jsonl) retains the exact ordered tool-call trace.

### Results ([`trials/upfront-finding-packet-repro-ab/result.json`](./trials/upfront-finding-packet-repro-ab/result.json))

| Model | Arm | Pass | Zero-Edit Off-Spec Rejections (`ur-01..02`) | Pre-Edit Read-Only Probes (`ur-03..04`) | Failing Repro Before Edit (`ur-03..04`) | Behavioral Turns | Static Turns (`ur-05..08`) | Total Turns | Post-Edit Scolds | Spend |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `meta/muse-ember-1.1` | `post-edit-tool-result-reminder` | `8/8` | `0/2` (`2/2` edited then reverted) | `0/2` | `0/2` | `38` | `30` | `68` | `9` | `$0.00825` |
| `meta/muse-ember-1.1` | **`upfront-finding-packet-repro`** | **`8/8`** | **`2/2` (100%)** | **`1/2`** | `0/2` | **`27` (`-28.9%`)** | **`19` (`-36.7%`)** | **`46` (`-32.4%`)** | **`0`** | **`$0.00525` (`-36.4%`)** |
| `deepseek/deepseek-flash` | `post-edit-tool-result-reminder` | `8/8` | `1/2` (`1/2` edited then reverted) | `0/2` | `0/2` | `19` | `18` | `37` | `10` | `$0.01595` |
| `deepseek/deepseek-flash` | **`upfront-finding-packet-repro`** | **`8/8`** | **`2/2` (100%)** | **`2/2` (100%)** | **`1/2`** | **`17` (`-10.5%`)** | **`15` (`-16.7%`)** | **`32` (`-13.5%`)** | **`0`** | **`$0.01192` (`-25.3%`)** |

**Takeaway (10A):** Delivering the behavioral-vs-static protocol *upfront* with the review finding strictly dominates post-edit `tool_result` reminders on every operational metric: **zero blind edits on off-spec claims (`4/4` clean rejections vs `1/4`)**, **`3/4` vs `0/4` pre-edit read-only probes on true bugs**, **`-29.2%` static-finding turns**, **`-25.7%` total turns**, **`-29.1%` spend**, and **`0` scolds**. (Formally recorded as `hold` on pass-rate criteria since both arms passed `16/16`.)

---

## 4. Sub-Trial 10B: Zero-Turn `FAIL -> PASS` Fixture-Substitution Reviewer Audit (`32` Episodes)

- **Design:** Strictly **0 builder turns** (`tools: []` isolated reviewer). `stock-reviewer` sees `SPEC`, plausible PR diff summary, final passing test suite (where the overwritten failing test snapshot is absent, mirroring real `isolated-review.mjs`), and builder summary. `fixture-substitution-audit` adds ONLY the `$0` `[test-fixture-substituted]` audit block when `detectFixtureSubstitutions` fires (`6/6` substitution defects, `0/2` benign controls).
- **Stock calibration pilot:** `4/8 (50.0%)` stock reviewer accuracy (`$0.01206`).

### Results ([`trials/fixture-substitution-reviewer-audit/result.json`](./trials/fixture-substitution-reviewer-audit/result.json))

| Model | Arm | Pass | Substitutions Caught (`fs-01..06`) | Benign Controls Approved (`fs-07..08`) | Audit FP on Benign | Invalid JSON (`I`) | Spend | Decision vs Stock |
|---|---|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-reviewer` | `3/8` | `1/6` | `2/2` | `0` | `0` | `$0.00326` | — |
| `meta/muse-ember-1.1` | **`fixture-substitution-audit`** | **`8/8`** | **`6/6` (100%)** | **`2/2` (100%)** | **`0`** | **`0`** | **`$0.00223` (`-31.6%`)** | **`advance` (`+5` net, `0` reg)** |
| `deepseek/deepseek-flash` | `stock-reviewer` | `3/8` | `3/6` | `0/2` | `0` | `1` | `$0.01297` | — |
| `deepseek/deepseek-flash` | **`fixture-substitution-audit`** | **`6/8`** | **`5/6`** | **`1/2`** | **`0`** | `2` | **`$0.00406` (`-68.7%`)** | **`advance` (`+3` net, `0` reg)** |

Total 10B spend: **`$0.02252`** (`-61.2%` cheaper in the audit arm because explicit forensic evidence lets the reviewer converge immediately without second-guessing).

---

## 5. Recommendations

1. **Graduate `[test-fixture-substituted]` (10B — `advance` on both models)** into `src/adapters/pi/setup-weakening-audit.mjs` for isolated review (`0` builder turns, `0/6` benign-refactor FP, `+8` combined valid gains across `16` pairs, `-61%` reviewer spend).
2. **Adopt upfront behavioral-vs-static finding-packet framing (10A)** in `src/adapters/pi/isolated-review.mjs` and retire noisy post-edit `tool_result` scolds (eliminates `19 -> 0` scolds, cuts static repair turns `-29%` and total repair spend `-29%`, and raises clean zero-edit off-spec rejections from `1/4 -> 4/4`).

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
