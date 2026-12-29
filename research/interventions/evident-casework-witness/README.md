# Evident-Validated Casework Witness & KNighter Recipe Crystallizer (`evident-casework-witness`)

## 1. What question did this trial answer?

The earlier incomplete [`casework-contract-checks`](../casework-contract-checks/README.md) pilot suggested giving the Rust `casework` CLI to a witness model might improve boundary/combinatorial detection, but left two open risks highlighted by **Evident** (*The Hitchhiker's Guide to Program Analysis, Part III*, 2026):
1. **Spec overreach (false alarms on clean builds)** when a witness asserts behavior not required by the normative specification or unchanged from `HEAD`.
2. **Weak/vacuous harnesses (false negatives)** when a check passes without executing the candidate's edited diff.

We built [`src/adapters/pi/casework-verifier.mjs`](../../../src/adapters/pi/casework-verifier.mjs) implementing:
- **Evident 3-gate deterministic validation** (normative spec-quote entailment via `auditSpecObligationQuote`, differential `HEAD`/control validation, and dynamic `NODE_V8_COVERAGE` diff-reachability via `measureV8DiffReachability`),
- **KNighter patch-grounded recipe crystallization** (`crystallizeCaseworkRecipe`: requires `pre-fix = fails 3/3` AND `post-fix = passes + reaches diff`), and
- **Background `$0`-LLM Casework sweep** (`createBackgroundCaseworkWorker`, wired opt-in into [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs)).

We then ran a pre-registered 108-episode prospective paired trial ([`trials/evident-casework-saved-builds/`](trials/evident-casework-saved-builds/plan.json)) on **DeepSeek V4.1 Flash**, **Muse Ember 1.1**, and **HY4.1 Flash** across 12 saved builds (8 defective + 4 clean passing builds across boundary, optional-dir, combinatorial, and isolation contracts), with equal-weight specificity grading.

## 2. Trial Results (`trials/evident-casework-saved-builds/`)

- **Plan Hash:** `0dbc9183989e72d3e945e4e888353cc75675db0abbe95754ee1325bc39b5244d`
- **Total Spend:** `$0.09459` across 108 live Pi witness episodes (`$0.00088`/episode mean).

| Pinned Model | `plain-witness` | `raw-casework-witness` | `evident-casework-witness` | Clean Build FP (`plain / raw / evident`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` | **`12/12`** (`$0.00581`, `145s`) | `12/12` (`$0.00659`, `160s`, cw `12/12`) | **`12/12`** (`$0.00581`, `143s`, cw `11/12`) | `0/4` / `0/4` / `0/4` | **`hold`** |
| `meta/muse-ember-1.1` | **`12/12`** (`$0.01090`, `146s`) | `12/12` (`$0.01566`, `190s`, cw `12/12`) | `11/12` (`$0.01638`, `199s`, cw `12/12`, 1 filtered) | `0/4` / `0/4` / `1/4` | **`retire`** |
| `tencent/hy4.1-flash` | **`12/12`** (`$0.00676`, `404s`) | `9/12` (`$0.01276`, `769s`, 3 timeouts) | `11/12` (`$0.01391`, `776s`, 1 timeout) | `0/4` / `0/4` / `0/4` | **`retire`** |
| **Pooled** | **`36/36` (`100%`, `$0.02348`)** | **`33/36` (`91.7%`, `$0.03501`)** | **`34/36` (`94.4%`, `$0.03610`)** | **`0/12` / `0/12` / `1/12`** | **1 hold, 2 retire** |

## 3. Honest Empirical Conclusions (Why Interactive Casework Lost & Where Bet 2 Actually Wins)

1. **Interactive `casework` inside the LLM witness search loop is net-negative on readable CLI contracts:**
   - Every single HY4.1 Flash miss (`3` in `raw-casework`, `1` in `evident-casework`) came from spending **18–22 turns** driving `casework` flags and hitting the 90s timeout, while `plain-witness` finished cleanly at `12/12` in half the time and half the cost.
   - Even on DeepSeek Flash and Muse Ember 1.1, interactive `casework` added **+13% to +44% cost** and **+10% to +31% wall time** over writing a direct Node probe, without beating `12/12` plain.
2. **Evident's deterministic gates worked exactly as theory predicted in the live traces:**
   - On `meta/muse-ember-1.1 | ecw-10-isolate-fail-abort`, Gate 2 (V8 diff-reachability) caught and filtered a real unreached probe (`diffLinesHit = 0/3`) while retaining the two valid probes.
   - On `meta/muse-ember-1.1 | ecw-03-batch-pass-clean` (the sole false alarm in the entire 108-episode trial), Ember flagged pre-existing `Number("0x19")` coercion already present on `HEAD`. Because the primary arm intentionally withheld the `HEAD` differential gate (to avoid leaking a `HEAD` oracle on greenfield features), it let those 3 probes through—while our recorded Gate 2b ablation (`passesCleanHead: false`) flagged **3/3** of them as pre-existing baseline behavior, which would have lifted Ember to `12/12` (`0/4` clean FP).
3. **Where Casework + Evident + KNighter *does* win:**
   - **Not** as an interactive CLI for a witness LLM to drive from scratch on readable diffs.
   - **Yes** as a **`$0`-LLM, background deterministic regression layer** (`createBackgroundCaseworkWorker` + `crystallizeCaseworkRecipe`): all 3 KNighter recipes in `check.mjs` validated cleanly (`pre-fix = failed 3/3`, `post-fix = passed + diff reached`) and caught regressions in `<350ms` in disposable copies during LLM think time (`0ms` finish wait, `$0` LLM spend), and Evident's `HEAD` differential gate (`checkKind: 'legacy_preservation'`) cleanly blocks pre-existing false alarms on refactors/bug fixes.

## Offline Verification

```bash
node --test test/casework-verifier.test.mjs
node research/interventions/evident-casework-witness/check.mjs
node research/interventions/evident-casework-witness/analyze.mjs
```
