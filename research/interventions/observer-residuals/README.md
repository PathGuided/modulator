# Can a state-invariant observer isolate multi-step bugs from their first non-zero innovation residual?

**`Ember 1.1` advanced from 5/8 to 7/8 recorded passes (zero regressions, 31.5% lower cost per pass), while `HY4.1 Flash` held (4/8 → 5/8, 37.6% lower cost per pass) and `DeepSeek V4.1` (8/8 → 6/8) and `Mistral 5 Nano` (8/8 → 7/8) retired.** Across 96 prospective calls ($0.107164 total), wrapping test execution in a zero-LLM public-invariant observer ([`observer.mjs`](observer.mjs)) outperformed both terminal step-24 errors and full 24-step trace dumps on shallow-reasoning and cutoff-prone routes, cut reasoning tokens by 20.8–72.8% across all four models, and showed how a public snapshot can reveal a fault several steps after the underlying mutation.

## 1. Observed failure and evidence

When a 24-step stateful integration test fails while unit tests pass, standard test runners present one of two outputs in `tool_result`:

- **Terminal-only assertion mismatch (`terminal-error`)**: prints only the step-24 discrepancy after an early fault has compounded across 14–16 subsequent transitions into 2–8 distorted snapshot fields. Under `terminal-error`, `Ember 1.1` (`minimal` reasoning, ~548 reasoning tokens/call) scored **5/8**, missing `orderbook-amend`, `circuit-credits`, and `escrow-slash`, while `HY4.1 Flash` hit the 24,000-token reasoning limit on 3 of 8 tasks (**4/8** passes).
- **Raw step-by-step trace dump (`full-trace-dump`)**: prints all 24 post-operation JSON snapshots (~2.3× input tokens) without evaluating invariants. On `HY4.1 Flash`, raw trace volume increased reasoning token spend to 149,090 tokens, **raising length cutoffs from 3 to 5** and dropping accuracy from **4/8 to 3/8** while increasing arm cost by 12.7%. On `DeepSeek V4.1` and `Mistral 5 Nano`, `full-trace-dump` added 46.6% and 31.5% in USD charges for zero accuracy gain (8/8 → 8/8).

## 2. Mechanism: Luenberger observers, innovation residuals, and observability delay

In state-space fault detection (**[Kalman 1960](https://doi.org/10.1115/1.3662552)**; **[Luenberger 1964, *IEEE Trans. Military Electronics*, MIL-8(2), 74–80](https://doi.org/10.1109/TME.1964.4323124)**), an observer monitors measurable outputs $y_t = h(x_t)$ against known conservation and structural laws $g(y_t, y_{t-1}, u_t) = 0$. The earliest step $t^*$ with non-zero innovation residual $r_{t^*} \neq 0$ isolates the transition where measurable invariants first broke.

Distinguishing exact mechanism from analogy:
- [`observer.mjs`](observer.mjs) is not an LLM prompt metaphor; it deterministically evaluates public contract invariants (supply conservation, capacity conservation, index-record bijections, and partition non-negativity—**zero oracle answer peeking**) after every transition $t = 0 \dots 24$ and emits only step $t^*$.
- Control theory also predicts the exact boundary condition where $t^*$ misleads diagnosis (**observability delay**): if transition $t_{\text{fault}}$ corrupts a latent state component in the unobservable kernel of $h(\cdot)$, $r_t$ remains zero until a later transition $t^* > t_{\text{fault}}$ projects that latent field into $y_{t^*}$.

## 3. What changes for the agent, and what stays fixed

Across all three arms, the agent receives the same module contract and public invariants (`INV-1`, `INV-2`), the same 75–103 line buggy JavaScript factory, the same two passing unit tests, the same pinned OpenRouter route settings (`temperature: 0.2`, `max_tokens: 24000`, fenced ```` ```js ``` ```` output), and the same hidden `node:vm` multi-sequence grading harness ([`tasks.mjs`](tasks.mjs)). Only the `tool_result` diagnostic block changes:

- **`terminal-error`**: step-24 final snapshot field mismatches only.
- **`full-trace-dump`**: step-24 mismatch plus all 25 raw snapshots (`steps 00..24`).
- **`first-residual`**: step-24 mismatch plus the ~150-token First Non-Zero Innovation Residual at step $t^* \in [8, 10]$ (`operation`, `violatedInvariant`, `residual`, `stateBefore`, `stateAfter`, omitting steps $t^* + 1 \dots 24$).

## 4. Predictions, observed harms, and paired results

The [frozen plan](trials/first-innovation/plan.json) (`planHash` `50648af4d1da21df8a4ae935f0ad622a7d8fa0d96de338a9f9f26bbe1a12acf9`) registered [`decisions.mjs`](../../trials/decisions.mjs) per-model advancement criteria (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxCostPerPassRatio: 1.25`) across eight disjoint domains (`escrow-slash`, `shard-rebalance`, `orderbook-amend`, `wal-compactor`, `token-vesting`, `circuit-credits`, `scheduler-quota`, `inventory-ledger`).

| Model (pinned provider) | `terminal-error` | `full-trace-dump` | `first-residual` | Reasoning tokens (`term` → `full` → `res`) | Cost / pass (`term` → `res`) | Cost ratio | Verdict |
| --- | :---: | :---: | :---: | --- | --- | ---: | :---: |
| Ember 1.1 (`meta`) | 5/8 | 6/8 | **7/8** | 4,380 → 3,548 → 3,471 | $0.000941 → $0.000645 | **0.68×** | **`advance`** |
| HY4.1 Flash (`tencent/fp8`) | 4/8 (3C) | 3/8 (5C) | 5/8 (2C) | 133,400 → 149,090 → 100,920 | $0.004944 → $0.003087 | 0.62× | `hold` |
| DeepSeek V4.1 (`pareto-inference/fp8`) | 8/8 | 8/8 | 6/8 | 18,397 → 28,089 → 11,468 | $0.000788 → $0.000818 | 1.04× | `retire` |
| Mistral 5 Nano (`mistral/contributor`) | 8/8 | 8/8 | 7/8 | 32,869 → 41,714 → 8,924 | $0.000658 → $0.000353 | 0.54× | `retire` |

Total spend across the 96 calls was **$0.107164** ($0.036055 `terminal-error`, $0.043780 `full-trace-dump`, and $0.027328 `first-residual`), with zero replies marked invalid (`I = 0`) across all routes.

### Route-by-route mechanism breakdown

- **`meta/muse-ember-1.1` (`advance`, `promising`)**: Gained `+2` valid repairs (`orderbook-amend` at $t^* = 10$ and `circuit-credits` at $t^* = 9$, the latter missed by both `terminal-error` and `full-trace-dump`) with `0` losses, reducing total USD by 4.1% and cost per pass by **31.5%** (`0.68×`).
- **`tencent/hy4.1-flash` (`hold`, `inconclusive`)**: Beat `full-trace-dump` by `+3` gains / `−1` loss (`3/8 → 5/8`) and reduced cost per pass by **37.6%** vs `terminal-error`, but its `+1` gain over `terminal-error` (`escrow-slash`) recovered a 24k reasoning cutoff (`C → P`), which [`decisions.mjs`](../../trials/decisions.mjs) rightly excludes from `validGains`.
- **`deepseek/deepseek-v4.1-flash-1214` and `mistralai/mistral-5-nano` (`retire`, `harmful`)**: Both routes scored **8/8** under `terminal-error`, using 18.4k and 32.9k reasoning tokens respectively. Under `first-residual`, both cut reasoning tokens sharply (−37.7% on DeepSeek; **−72.8%** and **−46.4% cost/pass** on Nano), **but** both failed `escrow-slash` (`hidden_sequence_mismatch` in [`observations.json`](trials/first-innovation/observations.json)). In `escrow-slash`, `partialRelease` (step 6) failed to decrement internal fields `d.cashLocked` and `d.creditUsed`, which were not exposed in `snapshot()` until `cancelDeal` refunded them at step $t^* = 9$. Both replies passed the 24-step scenario and failed a hidden sequence. The logs omit the repair code and the failing sequence ID. A local fix in `cancelDeal` is one possible explanation.

## 5. Limitations and offline reproduction

First-innovation residual filtering requires domain invariants expressed over observable snapshot fields and single-turn repair on 75–103 line modules (`repeats: 1`). For routes that already solve small modules by full static audit, emitting $t^*$ without noting earlier unverified transitions on the same entity risks premature anchoring when internal state is partially unobservable.

The original grader accepted some unfenced replies, checked the two unit scenarios only for exceptions, and omitted bounds on escrow balances, pinned slots and checkpoint positions. The current grader requires fenced JavaScript, compares each unit scenario’s final snapshot with the oracle, and checks those bounds after each transition. The saved marks and decisions describe the original run. Without the raw repairs, we cannot determine whether stricter grading would change them.

The offline checks use repository fixtures. Run any future grading of untrusted replies in a disposable environment with an external time limit. The VM shares host objects and its timeout does not cover every call.

Run these offline checks from the repository root:

```sh
node research/interventions/observer-residuals/check.mjs
node research/interventions/observer-residuals/analyze.mjs
node research/trials/registry.mjs
```
