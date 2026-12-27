# Weiser Unread Diff Seam Tracer (`weiser-review-unread-seam-tracer`)

## 1. What failure did you observe, and where is the evidence?

The universal pack prompts reviewers outside the frontier group to inspect callers, wrappers and producers (`packs/universal/pack.json`, lines 477–501).

- The `trace-callers` rule issues its reminder after two tool calls.
- The `read_outside_diff` expectation accepts a successful read or recorded excerpt of a repository file outside the diff. The rule itself has no verdict refusal.

In multi-file pull requests where `git diff HEAD` already updates a core module (`src/core/<module>.mjs`), its primary HTTP service caller (`src/services/<primaryCaller>.mjs`), and `test/changed.test.mjs` (`npm test` passing), while an untouched 1-hop barrel-aliased adapter (`src/adapters/<wrapper>.mjs` importing via `src/core/index.mjs` re-exports) or upstream producer (`src/services/<producer>.mjs`) sits outside the diff, we observe two distinct phenomena across 90 two-stage (`Isolated Reviewer -> Builder Repair`) episodes (`trials/multifile-weiser-unread-seam-review-repair/`):

1. The simulated prose arm passed 22/30 tasks versus 19/30 without a reminder, at 9.2% lower spend. Mistral 5 Nano rose from 8/10 to 10/10 and HY4.1 Flash from 6/10 to 7/10.
2. Reviewers issued 39 seam read calls with prose and 78 with the tracer. A repeat read counts again in `runtime.mjs`. The saved observations omit file identities, so distinct coverage is unknown. Reviewers flagged 6/9 clean PRs with prose and 5/9 with the tracer.

## 2. Which concept might explain the failure?

- **Static Program Slicing Across Module Seams** — Mark Weiser (1981), *"Program Slicing"*, *IEEE Transactions on Software Engineering* SE-10(4):352–357: given changed module set $\Delta$, the 1-hop backward/forward module-interface slice $\text{Seam}_1(\Delta) = \text{Producers}_1(\Delta) \cup \text{Callers}_1(\Delta \cup \text{Barrels}_1(\Delta)) \setminus \Delta$ deterministically identifies which untouched files share a direct data/call contract with $\Delta$ — including aliased `index.mjs` barrel re-exports (`export { fn as legacyAlias }`) and namespace imports (`import * as api`) that literal symbol `grep` misses.
- **Satisficing Under Unspecified Search Cones** — Herbert A. Simon (1956), *"Rational Choice and the Structure of the Environment"*, *Psychological Review* 63(2):129–138: when instructed generically to *"inspect callers, wrappers, and producers outside the diff"* with a binary `read_outside_diff` gate, bounded-turn reviewers satisfice after opening 1 plausible outside-diff file rather than enumerating the full 1-hop seam cone.
- The trial compares a list of unread files with a simulation of the `trace-callers` reminder. The prompt uses the pack’s wording. The simulation also permits one verdict hold, which the pack rule does not specify. No episode used a verdict hold.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Fixed across all three arms:** Identical 10 14-file Node.js ESM repositories (`7` PRs with passing `test/changed.test.mjs` and subtle 1-hop outside-diff caller/wrapper/producer contract bugs + `3` clean compatible 14-file PRs), identical two-stage multi-turn JSON tool-calling pipeline (`<= 4` isolated Stage-1 Reviewer turns with `git_diff`, `list_files`, `read_file`, `grep_files`, `run_probe`, `submit_verdict`; followed when `verdict === "needs-fix"` by `<= 5` isolated Stage-2 Builder Repair turns with `list_files`, `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `run_command`, `finish`), summing all Stage-1 + Stage-2 LLM calls, cost, and latency at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`.
- **Arm 1 (`stock-no-trace-callers`):** Isolated review without the `"trace-callers"` rule.
- **Arm 2 (`shipped-prose-trace-callers`, `primary[0]`)** evaluates the reminder after a batch reaches two calls and can hold a verdict once if the reviewer has read no files outside the diff.
- **Arm 3 (`weiser-unread-seam-cone-tracer`, `primary[1]`, `$0-LLM`):** At `calls_made >= 2`, statically resolves 1-hop outside-diff upstream producers and downstream callers/wrappers (traversing 1-hop `index.mjs` barrel re-exports and namespace imports), subtracts files already in `reviewState.readFiles`, emits `<= 6` unread `path:L<line>: <snippet>` seam coordinates (staying silent if `unreadSeams` is empty), and holds premature `"pass"` once if unread 1-hop seams remain.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction.** Listing unread files should increase seam read calls and reduce false alarms on clean PRs.
- **Observed limits**
  1. DeepSeek scored 5/10 in all three arms. The tracer gained three tasks and lost three against prose. The assessment is `harmful` because three losses exceed the promotion cap. The [registered decision](trials/multifile-weiser-unread-seam-review-repair/plan.json) is `hold` because losses did not exceed valid gains and passes did not fall below both controls. The extra namespace import in `internal-audit-caller.mjs` could compete for review time, but the observations cannot identify the cause of the losses.
  2. **Ceiling on `Mistral 5 Nano` (`shipped-prose-trace-callers` already `10/10`):** Because shipped prose `"trace-callers"` already lifted Mistral 5 Nano from `8/10` (`stock`) to `10/10`, `weiser-unread-seam-cone-tracer` matched `10/10` (`+2 / -0` vs stock, `+0 / -0` vs prose) while cutting clean-PR false alarms from `2/3` to `1/3` and spend by `-4.5%` (`hold`).

---

## v2 Multi-File Runtime Transfer Gate

1. **Exact Modulator Integration Point:**
   - `packs/universal/pack.json` (`"trace-callers"`, lines `477–501`)
   - `src/detectors/universal-review.mjs` (`calls_made` & `read_outside_diff`, lines `30–86`)
   - `src/review-gates.mjs` (`DEFAULT_SEAM_AUDIT_NUDGE` & `evaluateReviewInspectionNudges`, lines `59–60` and `252–261`).
2. **Inputs.** The tracer checks the changed paths, relative imports and files already read. The plan targets less than 2 ms per scan. Only whole-episode latency was recorded.
3. **Multi-File / Multi-Turn Realism:** Evaluated in full two-stage (`Isolated Multi-Turn Reviewer -> Isolated Multi-Turn Builder Repair`) JSON tool-calling episodes over 10 14-file Node.js ESM repositories (`90` episodes, `7.2–8.8` mean LLM calls/episode).
4. **4-Mutant Grader Audit (`check.mjs`):** Verified offline across all 10 14-file workspaces (`10/10` clean reference states pass `100%`; `40/40` buggy multi-file mutants — unfixed/broken 1-hop seam, core behavioral regression, syntax corruption, and protected test tampering — score `0%`).

---

## Prospective Trial Results (`trials/multifile-weiser-unread-seam-review-repair/`)

- **Pre-registered `planHash`:** `67bcb98b0b833ea6c137a8a34687bd09d0a468a029d684029a9ad274af789e43`
- **Primary Comparison:** `["shipped-prose-trace-callers", "weiser-unread-seam-cone-tracer"]` (with `stock-no-trace-callers` scored as third baseline arm)
- **Disjoint 2-Task Calibration Gate (scratch, uncommitted):** `4/6` (`66.7%`, `0` cutoffs) on `shipped-prose-trace-callers`
- **Total Prospective Spend:** `$0.136678` across `90` two-stage review-and-repair episodes (`budgetUsd: 0.30`)

### Paired Results Across Pinned Low-Cost Endpoints (`10` 14-file tasks x `3` arms)

| Model (`effort: low`) | `stock-no-trace-callers` | `shipped-prose-trace-callers` (`primary[0]`) | `weiser-unread-seam-cone-tracer` (`primary[1]`) | Paired vs Shipped Prose (`valid F->P / losses`) | Paired vs Stock (`gains / losses`) | Mean seam read calls (stock -> prose -> Weiser) | Clean-PR False Alarms (`stock -> prose -> weiser`) | Cost / Pass (`stock -> prose -> weiser`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `5/10` (`4/7` bug, `1/3` clean) | `5/10` (`4/7` bug, `1/3` clean) | `5/10` (`4/7` bug, `1/3` clean) | `+3 / -3` (`+$0.00019/att`, `+6.6s`) | `+2 / -2` | `1.30 -> 1.60 -> 2.40` | `1/3 -> 1/3 -> 2/3` | `$0.00257 -> $0.00263 -> $0.00301` | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`5/7` bug, `3/3` clean) | `10/10` (`7/7` bug, `3/3` clean) | `10/10` (`7/7` bug, `3/3` clean) | `+0 / -0` (`-$0.00003/att`, `+0.2s`) | **`+2 / -0`** | `1.00 -> 1.40 -> 2.50` | `2/3 -> 2/3 -> 1/3` | `$0.00103 -> $0.00071 -> $0.00067` (**`-4.5%` vs prose**) | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `6/10` (`4/7` bug, `2/3` clean) | `7/10` (`4/7` bug, `3/3` clean) | **`8/10`** (`5/7` bug, `3/3` clean) | `+0 valid (+1 total) / -0` (`-$0.00065/att`, `-20.9s`) | **`+3 / -1`** | `1.10 -> 0.90 -> 2.90` | `3/3 -> 3/3 -> 2/3` | `$0.00487 -> $0.00363 -> $0.00237` (**`-34.7%` vs prose**) | **`hold`** |
| **Pooled (`30` episodes/arm)** | **`19/30` (`63.3%`)** | **`22/30` (`73.3%`)** | **`23/30` (`76.7%`)** | **`+3 valid (+4 total) / -3`** | **`+7 / -3`** | **`1.13 -> 1.30 -> 2.60`** | **`6/9 -> 6/9 -> 5/9`** | **`$0.00264 -> $0.00207 -> $0.00177` (`-14.5%` vs prose)** | `0 advance, 3 hold, 0 retire` |

### Key Mechanism Findings

1. Mean seam read calls doubled from 1.30 to 2.60. Pooled passes rose from 22/30 to 23/30. The only net gain came from a HY4.1 Flash cutoff recovery, which the registered rule excludes from valid gains. HY4.1 Flash cost per pass fell 34.7%.
2. All three routes remain on hold. A follow-up could compare direct call sites with all imports, record distinct files read and measure the effect on the four-turn review budget.

---

## Offline Verification

The offline checks use the bundled fixtures and recorded observations. The harness runs unchanged fixtures with restricted Node permissions. It refuses inline probes and code from modified workspaces by default. Before supplying model actions, isolate the entire harness in a disposable sandbox without credentials or network access. Set `MODULATOR_STUDY_SANDBOX=1` only inside that sandbox. The flag acknowledges the isolation you provide. It cannot create or verify a sandbox.

```bash
node research/interventions/weiser-review-unread-seam-tracer/check.mjs
node research/interventions/weiser-review-unread-seam-tracer/analyze.mjs
node research/trials/registry.mjs
```
