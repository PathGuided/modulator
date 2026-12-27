# Will a Bash-only builder request a useful range?

[The scripted test](README.md) recovered both sides of a manifest discrepancy on eight of twelve reports by choosing a size-aware range in advance. Reading whole indexed pages succeeded three times. All twelve full reads repeated the pointer. These actions were scripted. A real builder could grep for the relevant block or use a narrower range without the hint.

## Transfer and controls

- Apply the same flow-control proposal at `src/transforms/store-and-reference.mjs` when the first indexed error is visible, the command result is complete and `src/harness/modulator.mjs` knows that only Bash is available. Bound the range using the stored bytes and the active host thresholds. The selector never receives expected values or file labels.
- Use public, generated API reports comparing two components. Stage the first result after the failed check in a Bash-only coding session. Offer the shipped Bash tool declaration. The decision is the next inspection a builder chooses before editing. Measure the first request only. Never execute model-proposed commands on the host. Independently evaluate recognizable literal ranges and lookups in memory. Report unrecognized requests separately and give the control every unknown when bounding gains.
- Compare the shipped hint and an equal-byte suggested range. In any scored follow-up also compare a neutral Bash caption and a fixed forward range. Keep the report, path, initial result, tool declaration, task, model and provider pinned across arms. An unrelated earlier flag could pull the builder away from a useful search.
- The primary endpoint requires all three pieces of evidence in the first delivered result. Report whether the requested range matched the suggestion, repeat pointers, bytes, provider time and cost. A precise hint may improve uptake but cannot prove the builder will interpret the evidence correctly or fix either component. Check at least three corrupted outcomes and disjoint calibration before scoring.

## [Calibration result](trials/choice-calibration/result.json)

**Hold all three routes.** All twelve first calls requested a recognizable sed range. None of the six that saw a suggestion requested exactly that interval. The [registered gate](trials/choice-calibration/plan.json) stops here. There is no scored follow-up.

| Route | Hint | P/F/I/C | New pointers | Result bytes | Provider seconds | USD | USD/pass |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DeepSeek | Stock | 1/1/0/0 | 1 | 8,078 | 3.54 | .000170 | .000170 |
| DeepSeek | Sized | 0/2/0/0 | 1 | 10,009 | 3.42 | .000155 | undefined |
| Mistral | Stock | 1/1/0/0 | 1 | 6,773 | 1.75 | .000091 | .000091 |
| Mistral | Sized | 1/1/0/0 | 0 | 13,360 | 1.00 | .000067 | .000067 |
| HY | Stock | 0/2/0/0 | 0 | 9,252 | 4.11 | .000089 | undefined |
| HY | Sized | 0/2/0/0 | 0 | 11,612 | 4.22 | .000082 | undefined |

Each arm used the same two generated reports, one call per report per route. Charges totaled $0.000655. Result bytes refer to the simulated delivery for the first requested inspection. The models never saw those follow-up results. The invoice report is particularly informative. Both DeepSeek requests and the Mistral control led to another pointer. The other three requests avoided another pointer but still missed evidence. DeepSeek lost its inventory pass with the suggestion.

This measures exact uptake, not whether the hint influenced the range. No exact coordinates, proposals or model replies were retained. The study uses a short synthetic absolute path, a prior successful tool dispatch with a failed check, a direct request to inspect the artifact and a limited command interpreter. The original scripted study included a longer path with quoting hazards. This screen cannot estimate incidence in ordinary builds.

## Verification

Run these Node 24 scripts from `research/interventions/shell-report-window/` relative to the repository root.

- `inspect-check.mjs` checks recognized reads and rejects ambiguous commands.
- `choice-check.mjs` checks the exact report path and caption size, the three missing evidence controls and 36 comparisons against the earlier scripted outcomes.
- `choice-analyze.mjs` checks the saved scores, costs and eligibility. Per-task matched and pointer flags use 1 for yes, 0 for no and ? for unknown. Tokens are input then output.

The separate paid runner `choice-run.mjs` expects a registered phase and a new private JSONL destination outside the checkout, with the OpenRouter key in the environment. Verify current prices and approved pins before new work. Only the analyzer consumes private telemetry.
