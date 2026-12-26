# Does Demers-Goyal virtual-time fair queuing with idle-rejoin clamping eliminate size blindness and wakeup monopolization?

**All three evaluated routes advanced with zero losses against `direct`: `mistralai/mistral-5-nano` (`5/10 [2C] -> 10/10 [0C]`, `+3` valid `F -> P` gains and `+2` cutoff rescues, `0` losses, `0.23x` cost per pass, `0.39x` reasoning tokens), `deepseek/deepseek-v4.1-flash-1214` (`3/10 -> 9/10`, `+6` valid gains, `0` losses, `0.37x` cost per pass), and `tencent/hy4.1-flash` (`2/10 -> 6/10`, `+4` valid gains, `0` losses, `0.34x` cost per pass).** Across 90 paired synthesis requests (`$0.062779` total against a `$0.14` ceiling), explicit Demers-Goyal virtual-time fair queuing lifted aggregate 4-probe pass counts from `10/30` (`direct`) and `9/30` (`fair-scheduling-advice`) to **`25/30` (`83.3%`)**. Among submissions that reached the idle probe, failures fell from `9/19` (direct) and `7/16` (advice) to **`0/27`** (clamp). Three clamp submissions failed the first probe, leaving their idle behavior unknown. Length cutoffs fell from `2/30` and `8/30` to **`0/30`**.

## Four design questions

- **What failure did you observe, and where is the evidence?** When implementing multi-tenant weighted schedulers over variable-cost requests, packets, frames, or I/O commands (`direct` baseline `10/30 = 33.3%`), the first two probes target these possible failure mechanisms:
  1. **Job-count vs. work-cost blindness (`size_blind_round_robin_hazard`, 9 first failures among 28 direct submissions reaching this probe):** Round-robin or unweighted deficit loops schedule proportional to *item count* rather than item service cost $L_k$ (or mis-scale asymmetric read/write IOPS and prompt+decode token costs), allowing heavy-item tenants to capture up to `20x` the throughput of equal-weight small-item tenants.
  2. **Idle-flow wakeup monopolization (`idle_wakeup_monopoly_hazard`, 9 of 19 direct and 7 of 16 advice submissions reaching this probe):** Models that do track cumulative virtual service `vtime[f] += cost / weight` can omit the monotonic system virtual clock clamp on idle arrival or resume. After active Flows A and B advance virtual time to `V = 3,500` while Flow C sits empty at `vtime[C] = 10`, a waking burst on Flow C monopolizes `100%` of dispatches until `vtime[C]` catches up to `3,500`, completely starving live flows.
- **Which concept might explain the failure?** Packet-switched Weighted Fair Queuing ([Demers, Keshav & Shenker, *ACM SIGCOMM* 1989](https://doi.org/10.1145/75246.75248)) and Start-Time Fair Queuing ([Goyal, Vin & Cheng, *ACM SIGCOMM* 1996](https://doi.org/10.1145/248156.248171)) simulate fluid Generalized Processor Sharing (`GPS`) via a monotonic virtual clock `systemV`:
  - **Empty-arrival / resume wakeup clamp (`flow.cursor = Math.max(systemV, flow.cursor)`):** Clamping a flow's cursor **specifically when transitioning from empty, paused, muted, or fast-pass state into active WFQ eligibility** prevents idle credit hoarding while ensuring continuously backlogged large-packet flows never have their virtual finish times pushed forward by competing small-packet dispatches.
  - **Dynamic head-of-line evaluation (`S = flow.cursor`, `F = S + head.cost / flow.weight`):** Evaluating `F` dynamically on each flow's current head item (rather than pre-stamping queued items at `enqueue` time) makes mid-queue cancellations zero-charge and makes dynamic weight updates take effect immediately without restamping queues.
- **What exactly changes for the agent, at what moment, and what stays fixed?** Every single-turn prompt supplies the identical functional scheduler specification, method contracts, temperature (`0.2`), `max_tokens` (`24000`), and pinned OpenRouter provider; only the scheduling guidance block varies across:
  - `direct` (`primary[0]`): functional class specification and method signatures only.
  - `fair-scheduling-advice`: matched-attention prose reminder warning against size blindness, small-flow starvation, bursty jitter, cancellation charges, and idle/paused wakeup monopolization.
  - `wfq-virtual-clock-clamp` (`primary[1]`): explicit Demers-Goyal `systemV` monotonic virtual clock, `Math.max(systemV, flow.cursor)` empty-arrival/resume clamp, and dynamic head-of-line `F = S + L / w` dispatch architecture.
- **What improvement do you predict? Where could the same intervention cause harm?** Under registered `criteria` (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxCostPerPassRatio: 1.35`), we predicted `wfq-virtual-clock-clamp` would raise 4-probe pass rates and reduce cost per pass against `direct` while outperforming `fair-scheduling-advice`.
  - **Nearby reversal regime (hard real-time `EDF` deadline scheduling):** Virtual-time WFQ isolates tenant bandwidth shares regardless of wall-clock urgency. On hard real-time Earliest-Deadline-First ([Liu & Layland, *J. ACM* 1973](https://doi.org/10.1145/321738.321743)) control loops where low-weight flows emit urgent short-deadline packets, proportional WFQ pacing delays urgent packets behind higher-weight slack traffic, causing deadline misses that EDF avoids.

## Prospective results (`wfq-virtual-clock-and-idle-rejoin`)

[Trial plan](trials/wfq-virtual-clock-and-idle-rejoin/plan.json) (`planHash: 5e0930781831d75aad0ae8c3bce0556c1e5ca94433c9e830a7103db5200f852d`) evaluated 10 multi-tenant proportional-share schedulers (`api-gateway-byte-multiplexer`, `gpu-token-batch-scheduler`, `webhook-worker-pause-pool`, `nvme-iops-cost-scheduler`, `stream-partition-byte-poller`, `rpc-priority-tier-wfq`, `render-farm-frame-queue`, `two-level-hierarchical-wfq`, `burst-credit-sustained-arbiter`, and `sandbox-cpums-timeslicer`; `repeats: 1`, 90 calls across the three lower-cost [pinned OpenRouter routes](../../../docs/current-pinned-providers.md), total spend `$0.062779` against `$0.14`). The grader runs up to four probes in order using `node:vm` with a 450 ms timeout per probe. They test work-size proportionality, idle rejoin, high-ratio interleaving and task-specific controls. A pass requires all four. The grader stops on the first failure, including an exception or timeout. The label identifies the probe that stopped grading, so it cannot establish the underlying cause. The mean counts consecutive probe passes from the start, with zero for cutoffs and invalid answers.

**Warmup deviation.** The plan specified at least 5,000 virtual units before rejoin. The actual warmups vary by task. For example, the NVMe probe dispatches 351 eight-page reads including one from the flow that goes idle. The two active volumes each receive 175 reads under the reference schedule, or 1,400 units apiece. The recorded results apply to the implemented warmups. A holdout should verify the planned threshold before rejoin.

See [anonymized observations](trials/wfq-virtual-clock-and-idle-rejoin/observations.json) and [scored results](trials/wfq-virtual-clock-and-idle-rejoin/result.json).

| Model (pinned provider) | `direct` | `fair-scheduling-advice` | `wfq-virtual-clock-clamp` | First failures on size / idle probes (`direct -> advice -> wfq`) | Reasoning tokens (`direct -> advice -> wfq`) | Cost / pass (`direct -> wfq`, ratio) | Decision |
| --- | ---: | ---: | ---: | :---: | :---: | --- | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 2/10 | 1/10 | **6/10** | `4 / 4` -> `6 / 3` -> **`2 / 0`** | 0 -> 0 -> 0 (`none`) | $0.000750 -> $0.000258 (**`0.34x`**) | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 3/10 | 6/10 | **9/10** | `2 / 5` -> `0 / 4` -> **`1 / 0`** | 0 -> 0 -> 0 (`none`) | $0.000719 -> $0.000266 (**`0.37x`**) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 5/10 (`2C`) | 2/10 (`8C`) | **10/10** (`0C`) | `3 / 0` -> `0 / 0` -> **`0 / 0`** | 122,861 -> 231,691 -> **47,698** (**`0.39x`**) | $0.003148 -> $0.000711 (**`0.23x`**) | **`advance`** |

### Mechanistic findings

1. **Active-control separation (`fair-scheduling-advice` vs. `wfq-virtual-clock-clamp`):**
   - On **`deepseek/deepseek-v4.1-flash-1214` (`advance`, `3/10 -> 6/10 -> 9/10`, `0` losses vs `direct`, `0.37x` cost/pass)**, size-probe failures were 2, 0 and 1 for direct, advice and clamp. Idle-probe failures were **5/8, 4/10 and 0/9** among submissions reaching it. The clamp guidance lifted DeepSeek from `6/10` to `9/10` (`0.69x` cost per pass vs `fair-scheduling-advice`).
   - On **`mistralai/mistral-5-nano` (`advance`, `5/10 -> 2/10 -> 10/10`, `0` losses, `0.23x` cost/pass vs `direct` and `0.05x` [`20x` cheaper!] vs `fair-scheduling-advice`)**, the advice arm used more reasoning tokens than direct (`122,861 -> 231,691` reasoning tokens, `8/10` 24,000-token cutoffs, `928.8s` latency). Supplying the Demers-Goyal architecture solved **`10/10` (`40/40` probes, `0` cutoffs)** while cutting reasoning tokens by **`61.2%` vs `direct` (`79.4%` vs `fair-scheduling-advice`)**, latency by `58.6%` (`487.7s -> 202.0s`), and total arm spend by `54.8%` (`$0.015741 -> $0.007114`).
2. **`tencent/hy4.1-flash` (`advance`, `2/10 -> 1/10 -> 6/10`, `+4` valid gains, `0` losses, `0.34x` cost/pass):** HY4.1 Flash tripled its verified pass count over `direct` (`6x` over `fair-scheduling-advice`), with idle-probe failures of 4/6, 3/4 and 0/8 among submissions reaching it. Mean consecutive probe passes rose from `1.2/4` (`0.7/4` on advice) to `3.0/4`. Output tokens fell `9.2%` (`9,548 -> 8,674`).

## Limitations and scope

All 10 tasks were single-file synchronous in-memory JavaScript schedulers (`repeats: 1`) with linear scan over active flows ($O(F)$ per dequeue). High-cardinality production multiplexers ($F \ge 10{,}000$ concurrent active tenants) should maintain an indexed min-heap over active flows' head-of-line virtual finish times $F$ ($O(\log F)$ per enqueue/dequeue), and systems mixing hard real-time deadlines with proportional bandwidth shares require two-stage EDF-within-WFQ or CBS (Constant Bandwidth Server) admission control. Independent holdout confirmation is required before promoting a live profile change across the three routes.

## Offline verification

Run these commands from the repository root without API access:

```bash
node research/interventions/demers-virtual-time-fair-queuing/check.mjs
node research/interventions/demers-virtual-time-fair-queuing/analyze.mjs
```
