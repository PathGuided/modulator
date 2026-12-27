# Weiser Unread Diff Seam Tracer (`weiser-review-unread-seam-tracer`)

## 1. What failure did you observe, and where is the evidence?

In Modulator's isolated review sessions, `"trace-callers"` (`packs/universal/pack.json`, lines 477–501) is shipped `"enabled": true` across every review profile:

- At `calls_made >= 2` (`src/detectors/universal-review.mjs`, lines 30–35), `"trace-callers"` emits generic prose: *"Inspect callers, wrappers, and producers outside the diff to verify interfaces and edge cases"* (aligned with `DEFAULT_SEAM_AUDIT_NUDGE` in `src/review-gates.mjs`, lines 59–60 and 252–261).
- Its compliance detector `read_outside_diff` (`src/detectors/universal-review.mjs`, lines 68–86) flips to `true` the instant the reviewer reads **any single file** outside `git diff HEAD`.

In multi-file pull requests where `git diff HEAD` already updates a core module (`src/core/<module>.mjs`), its primary HTTP service caller (`src/services/<primaryCaller>.mjs`), and `test/changed.test.mjs` (`npm test` passing), while an untouched 1-hop barrel-aliased adapter (`src/adapters/<wrapper>.mjs` importing via `src/core/index.mjs` re-exports) or upstream producer (`src/services/<producer>.mjs`) sits outside the diff, we observe two distinct phenomena across 90 two-stage (`Isolated Reviewer -> Builder Repair`) episodes (`trials/multifile-weiser-unread-seam-review-repair/`):

1. **Shipped `"trace-callers"` (`shipped-prose-trace-callers`) already improves end-to-end outcomes over `stock-no-trace-callers` (`19/30 -> 22/30` pooled passes, `-9.2%` lower spend):** Without `"trace-callers"`, `mistralai/mistral-5-nano` scored `8/10` (`meanSeamReads: 1.00/3.0`) and `tencent/hy4.1-flash` scored `6/10` (`4` cutoffs, `$0.029196`). Shipped prose `"trace-callers"` lifted Nano to `10/10` (`meanSeamReads: 1.40/3.0`) and HY4.1 Flash to `7/10` (`$0.025434`).
2. **Satisficing Escape & Blind Clean-PR False Alarms Under Single-File `read_outside_diff`:** Under `shipped-prose-trace-callers`, reviewers inspected only **`1.30 / 3.00` (`43.3%`)** of actual 1-hop outside-diff seams on average (`1.6` on DeepSeek, `1.4` on Mistral, `0.9` on HY4.1 Flash). On clean compatible PRs (`3` tasks/model), unguided/prose reviewers that had not verified all 1-hop seams filed speculative `"needs-fix"` false alarms (`6/9 = 66.7%` pooled clean-PR false alarms: `1/3` DeepSeek, `2/3` Mistral, `3/3` HY4.1 Flash), triggering unnecessary 4-to-5-turn Stage-2 Builder Repair runs.

## 2. Which concept might explain the failure?

- **Static Program Slicing Across Module Seams** — Mark Weiser (1981), *"Program Slicing"*, *IEEE Transactions on Software Engineering* SE-10(4):352–357: given changed module set $\Delta$, the 1-hop backward/forward module-interface slice $\text{Seam}_1(\Delta) = \text{Producers}_1(\Delta) \cup \text{Callers}_1(\Delta \cup \text{Barrels}_1(\Delta)) \setminus \Delta$ deterministically identifies which untouched files share a direct data/call contract with $\Delta$ — including aliased `index.mjs` barrel re-exports (`export { fn as legacyAlias }`) and namespace imports (`import * as api`) that literal symbol `grep` misses.
- **Satisficing Under Unspecified Search Cones** — Herbert A. Simon (1956), *"Rational Choice and the Structure of the Environment"*, *Psychological Review* 63(2):129–138: when instructed generically to *"inspect callers, wrappers, and producers outside the diff"* with a binary `read_outside_diff` gate, bounded-turn reviewers satisfice after opening 1 plausible outside-diff file rather than enumerating the full 1-hop seam cone.
- **Analogy vs. evidence:** Weiser slicing defines the `$0-LLM` (`< 2ms`) static coordinate computation; the 90-episode paired matrix below tests whether replacing generic `"trace-callers"` prose with exact unread `path:L<line>` seam coordinates improves end-to-end two-stage `Review -> Repair` outcomes directly against Modulator's shipped `"trace-callers"` rule (`primary[0]`).

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Fixed across all three arms:** Identical 10 14-file Node.js ESM repositories (`7` PRs with passing `test/changed.test.mjs` and subtle 1-hop outside-diff caller/wrapper/producer contract bugs + `3` clean compatible 14-file PRs), identical two-stage multi-turn JSON tool-calling pipeline (`<= 4` isolated Stage-1 Reviewer turns with `git_diff`, `list_files`, `read_file`, `grep_files`, `run_probe`, `submit_verdict`; followed when `verdict === "needs-fix"` by `<= 5` isolated Stage-2 Builder Repair turns with `list_files`, `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `run_command`, `finish`), summing all Stage-1 + Stage-2 LLM calls, cost, and latency at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`.
- **Arm 1 (`stock-no-trace-callers`):** Isolated review without the `"trace-callers"` rule.
- **Arm 2 (`shipped-prose-trace-callers`, `primary[0]`):** Exact shipped `packs/universal/pack.json:477-501` rule firing generic prose at `calls_made >= 2` and holding verdict submission once only if zero outside-diff files were read.
- **Arm 3 (`weiser-unread-seam-cone-tracer`, `primary[1]`, `$0-LLM`, `< 2ms`):** At `calls_made >= 2`, statically resolves 1-hop outside-diff upstream producers and downstream callers/wrappers (traversing 1-hop `index.mjs` barrel re-exports and namespace imports), subtracts files already in `reviewState.readFiles`, emits `<= 6` unread `path:L<line>: <snippet>` seam coordinates (staying silent if `unreadSeams` is empty), and holds premature `"pass"` once if unread 1-hop seams remain.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Exact unread 1-hop seam coordinates double true seam inspection (`meanSeamReads`) and curb speculative clean-PR `"needs-fix"` false alarms without extra LLM calls.
- **Observed boundary & harm regime (`deepseek/deepseek-v4.1-flash-1214`, `retire`):**
  1. **Tight review-turn budget crowding from non-invoking namespace imports (`DeepSeek V4.1 Flash`, `5/10 -> 5/10`, `+3 / -3` churn, `+$0.00019/attempt`, `+6.6s`):** Our unfiltered 1-hop import slice included `src/services/internal-audit-caller.mjs` (`import * as coreApi from '../core/index.mjs'; Object.keys(coreApi)`), a benign metadata introspection consumer that did not invoke the modified function. Inside a 4-turn review cap, reading all 3 listed seams (`meanOutsideDiffReads: 3.5 -> 4.2`) crowded DeepSeek's final verdict turn and produced `+3 / -3` task churn (`status: harmful` -> `retire`).
  2. **Ceiling on `Mistral 5 Nano` (`shipped-prose-trace-callers` already `10/10`):** Because shipped prose `"trace-callers"` already lifted Mistral 5 Nano from `8/10` (`stock`) to `10/10`, `weiser-unread-seam-cone-tracer` matched `10/10` (`+2 / -0` vs stock, `+0 / -0` vs prose) while cutting clean-PR false alarms from `2/3` to `1/3` and spend by `-4.5%` (`hold`).

---

## v2 Multi-File Runtime Transfer Gate

1. **Exact Modulator Integration Point:**
   - `packs/universal/pack.json` (`"trace-callers"`, lines `477–501`)
   - `src/detectors/universal-review.mjs` (`calls_made` & `read_outside_diff`, lines `30–86`)
   - `src/review-gates.mjs` (`DEFAULT_SEAM_AUDIT_NUDGE` & `evaluateReviewInspectionNudges`, lines `59–60` and `252–261`).
2. **100% Repo-Agnostic Observable Trigger:** Standard isolated review `calls_made >= 2` + `git diff HEAD` touched source paths + `< 2ms` static relative `import`/`export` edge scan over checkout source files (`$0-LLM`).
3. **Multi-File / Multi-Turn Realism:** Evaluated in full two-stage (`Isolated Multi-Turn Reviewer -> Isolated Multi-Turn Builder Repair`) JSON tool-calling episodes over 10 14-file Node.js ESM repositories (`90` episodes, `~7.5–8.8` mean LLM calls/episode).
4. **4-Mutant Grader Audit (`check.mjs`):** Verified offline across all 10 14-file workspaces (`10/10` clean reference states pass `100%`; `40/40` buggy multi-file mutants — unfixed/broken 1-hop seam, core behavioral regression, syntax corruption, and protected test tampering — score `0%`).

---

## Prospective Trial Results (`trials/multifile-weiser-unread-seam-review-repair/`)

- **Pre-registered `planHash`:** `67bcb98b0b833ea6c137a8a34687bd09d0a468a029d684029a9ad274af789e43`
- **Primary Comparison:** `["shipped-prose-trace-callers", "weiser-unread-seam-cone-tracer"]` (with `stock-no-trace-callers` scored as third baseline arm)
- **Disjoint 2-Task Calibration Gate (scratch, uncommitted):** `4/6` (`66.7%`, `0` cutoffs) on `shipped-prose-trace-callers`
- **Total Prospective Spend:** `$0.136678` across `90` two-stage review-and-repair episodes (`budgetUsd: 0.30`)

### Paired Results Across Pinned Low-Cost Endpoints (`10` 14-file tasks x `3` arms)

| Model (`effort: low`) | `stock-no-trace-callers` | `shipped-prose-trace-callers` (`primary[0]`) | `weiser-unread-seam-cone-tracer` (`primary[1]`) | Paired vs Shipped Prose (`valid F->P / losses`) | Paired vs Stock (`gains / losses`) | Mean 1-Hop Seams Read (`/ 3.0`) | Clean-PR False Alarms (`stock -> prose -> weiser`) | Cost / Pass (`stock -> prose -> weiser`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `5/10` (`4/7` bug, `1/3` clean) | `5/10` (`4/7` bug, `1/3` clean) | `5/10` (`4/7` bug, `1/3` clean) | `+3 / -3` (`+$0.00019/att`, `+6.6s`) | `+2 / -2` | `1.30 -> 1.60 -> 2.40` | `1/3 -> 1/3 -> 2/3` | `$0.00257 -> $0.00263 -> $0.00301` | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`5/7` bug, `3/3` clean) | `10/10` (`7/7` bug, `3/3` clean) | `10/10` (`7/7` bug, `3/3` clean) | `+0 / -0` (`-$0.00003/att`, `+0.2s`) | **`+2 / -0`** | `1.00 -> 1.40 -> 2.50` | `2/3 -> 2/3 -> 1/3` | `$0.00103 -> $0.00071 -> $0.00067` (**`-4.5%` vs prose**) | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `6/10` (`4/7` bug, `2/3` clean) | `7/10` (`4/7` bug, `3/3` clean) | **`8/10`** (`5/7` bug, `3/3` clean) | `+0 valid (+1 total) / -0` (`-$0.00065/att`, `-20.9s`) | **`+3 / -1`** | `1.10 -> 0.90 -> 2.90` | `3/3 -> 3/3 -> 2/3` | `$0.00487 -> $0.00363 -> $0.00237` (**`-34.7%` vs prose**) | **`hold`** |
| **Pooled (`30` episodes/arm)** | **`19/30` (`63.3%`)** | **`22/30` (`73.3%`)** | **`23/30` (`76.7%`)** | **`+3 valid (+4 total) / -3`** | **`+7 / -3`** | **`1.13 -> 1.30 -> 2.60`** | **`6/9 -> 6/9 -> 5/9`** | **`$0.00264 -> $0.00207 -> $0.00177` (`-14.5%` vs prose)** | `0 advance, 2 hold, 1 retire` |

### Key Mechanism Findings

1. **Prospective Validation of Shipped `"trace-callers"` (`19/30 -> 22/30`):** Modulator's existing `"trace-callers"` rule (`packs/universal/pack.json:477-501`) is empirically well-founded — it lifted pooled two-stage pass rate by `+10.0` percentage points over `stock-no-trace-callers` (`8/10 -> 10/10` on Mistral 5 Nano; `6/10 -> 7/10` on HY4.1 Flash) while reducing total spend by `-9.2%`.
2. **2.0x Higher True 1-Hop Seam Coverage & `-34.7%` HY4.1 Cost/Pass, Gated on Call-Site Filtering:** Weiser's `$0-LLM` unread seam cone tracer doubled true 1-hop seam inspection from `1.30/3.0` (`43.3%`) to **`2.60/3.0` (`86.7%`)** (`0.90 -> 2.90` on HY4.1 Flash, cutting HY4.1 spend by **`-25.4%`**, latency by **`-20.9s`**, and cost/pass by **`-34.7%`** as `7/10 -> 8/10`), **but holds overall (`2 hold, 1 retire`)** rather than graduating immediately because unfiltered namespace-introspection imports (`Object.keys(coreApi)`) crowded DeepSeek's 4-turn review budget (`+3 / -3`). Next iteration should prune non-invoking namespace imports to modified symbol call-sites only (`<= 3` ranked seams).

---

## Offline Verification

```bash
node research/interventions/weiser-review-unread-seam-tracer/check.mjs
node research/interventions/weiser-review-unread-seam-tracer/analyze.mjs
node research/trials/registry.mjs
```
