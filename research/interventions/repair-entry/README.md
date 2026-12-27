# When should Mistral spend effort on a rejected build?

[Increasing repair effort](../kahneman-repair-workload-escalation/README.md) left Mistral at seven passes out of ten, trading two wins for two losses. [A prior active harness experiment](../review-repair-effort/README.md) used DeepSeek at low and max. On the mixed review, reducing the setting increased actual reasoning tokens. [The effort index](../../trials/effort.md) distinguishes Mistral declaration edits from contract review at short output limits. It has no Mistral entry for repair at this pin and workload. We need to measure repair separately.

## Transfer gate

1. Borrow the [value of computation](../plan-turn-reasoning/README.md) from decision theory. A reviewer may identify what to inspect, but more reasoning might be useful only once local evidence arrives. Conversely, a builder that edits immediately might need the most reasoning up front. Test both predictions.
2. In [send](../../../src/harness/session.mjs), count calls to repairComplete after a needs-fix verdict. Offer a second handle via [the CLI](../../../src/cli/harness.mjs) and [family policy](../../../src/config/family-policy.mjs) only for Mistral 5 Nano inheriting low on active repair with no explicit level override. Change only the effort starting on call two. Never infer the correctness of a finding. No phase rules on file count, failing tests or subsequent green builds.
3. Compare all four combinations of minimal and low at entry and on later calls. Keep the initial builder, smoke run, reviewer, tool permissions, project and user request fixed across arms. Use the same two synthetic calibration tasks as the DeepSeek study. Measure only Mistral here. These results have their own denominator. Reuse the complete input matrices for detection of subtle losses across multiple JSON files.
4. Look for a rescue of the mixed case without damage on the accurate review, or the reverse. Count completed correct repairs, changed-case misses, collateral regressions, first actions, reasoning where the provider reports it, tokens, latency and cost per accepted repair. A confident immediate write, misleading criticism, wasted rereads or changed behavior outside the request can reverse a saving. A clean calibration result can nominate a panel only.

## Hold for Mistral 5 Nano

Each schedule passed both services with no unrelated regressions. The baseline was at ceiling, ending calibration. These are eight repairs of two distinct services. The 45 pinned calls cost $0.004531134. Neither the initial builder nor the scripted reviews made provider requests.

| Entry → later | P/F/I/C | Calls | Tool calls | Reasoning | Input / cached | Seconds | USD | USD/pass |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Low → low | 2/0/0/0 | 9 | 28 | 1,099 | 25,390 / 8,448 | 17.04 | 0.001002684 | 0.000501342 |
| Minimal → low | 2/0/0/0 | 17 | 30 | 1,467 | 54,744 / 26,752 | 24.18 | 0.001610264 | 0.000805132 |
| Low → minimal | 2/0/0/0 | 10 | 25 | 1,312 | 27,906 / 15,488 | 20.62 | 0.000875716 | 0.000437858 |
| Minimal → minimal | 2/0/0/0 | 9 | 24 | 1,452 | 25,643 / 8,448 | 18.39 | 0.001042470 | 0.000521235 |

Every entry requested five reads. Three also requested a shell operation. No entry attempted an immediate edit. The minimal start followed by low used 12 calls on dev-js-1, against five at inherited low. On dev-js-2 it used five against four. The reverse schedule cost 12.7% less than inherited low over the two repairs and took 21.0% longer. It consumed more output and reasoning tokens while receiving more cached input. Do not attribute the lower bill to reduced reasoning. The sessions were serial on a shared machine with no cache isolation.

This is a multi-turn comparison. The [single-call index](../../trials/effort.md) assumes one effort setting for one request. The rows here retain ordered schedule labels and per-service usage. They do not enter that index.

## Reproduce from the repository root

At 90703f06 with this study added, use Node 24.9 and Pi 1.10.0. The preflight covers both reference solutions, four mutations per service, shell and path restrictions, matched opening requests and four scripted schedules. The scorer checks aggregate costs, grades and the frozen plan. A private checkpoint also verifies the actual route, level, charge and sequence for each request.

```sh
D=research/interventions/repair-entry
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/analyze.mjs"
```

For paid replication only, set OPENROUTER_API_KEY and an external TMPDIR. Supply a fresh subdirectory name to run.mjs. Pass the resulting private checkpoint.jsonl path to analyze.mjs. No generated code or shell commands run. Only the approved literal commands are available.
