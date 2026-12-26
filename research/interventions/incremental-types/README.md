# Does a narrower edit protect a working declaration?

**Hold.** Nano saved 30% per accepted declaration with an explicit option to keep the draft. In the second sample it saved only 10% and lost a repair. Literal replacement failed to qualify against both controls on every route.

Two models [removed a useful restriction](../consumer-triage/README.md) while reconstructing an otherwise correct type. Following a conservative intervention approach, let the model explicitly leave the draft alone or change a small part. A literal edit also has a failure mode of its own. An ambiguous search string cannot be applied.

## First comparison

The [plan](trials/edits/plan.json) gives the same public request, prior declaration, draft, worker and client to three isolated calls. Full requires the complete module. KEEP allows that same answer or an explicit decision to retain the draft. Edit allows KEEP or one unique literal replacement. The host applies the change as text. TypeScript 5.9.3 checks the final declaration against the project and detached consumers.

All twelve drafts compile locally. Six [already protect the API](protected.mjs) and six [need to admit additional callers](narrow.mjs). Three of the required repairs relax an explicit prohibition. Reverting every relaxation would therefore lose valid repairs. The [results](trials/edits/result.json) charge all calls, including failures, and require all six protected drafts to pass.

| Route | Full / 12 | KEEP / 12 | Edit / 12 | KEEP cost per pass vs full |
| --- | ---: | ---: | ---: | ---: |
| Ember 1.1 | 12 | 12 | 12 | +14% |
| HY4.1 Flash | 3 | 4 | 5 | −27% |
| DeepSeek V4.1 Flash 1214 | 9 | 10 | 7 | −7% |
| Mistral 5 Nano | 12 | 12 | 12 | −30% |

On Nano, the six correct drafts cost $0.000784 with full output and $0.000414 with optional retention. The six needed repairs cost $0.000253 and $0.000310 respectively. Those subgroup costs are exploratory. A literal edit cost 20% more per pass than full output on Nano.

## Transfer

The [second plan](trials/mix/plan.json) kept the Nano format and 3,072-token allowance, and drew fresh responses on the 28 compiler-triage projects. Ten were correct and eighteen needed changes. Full output passed 28/28. Optional retention [passed 27/28](trials/mix/result.json) and failed delivery-mode. All ten initially correct projects passed in both arms. Changing the tasks and the share of correct drafts together prevents attributing the smaller saving to either alone.

Both trials used one draw per condition. The [extra checks](sensitivity.mjs) on the first trial test stored tuples, explicit undefined, retry on a ready state and an incorrect encoding. None of [42 submitted modules](trials/edits/sensitivity.json) changed grade. The second trial includes the [extra consumer checks](../consumer-triage/sensitivity.mjs) from the outset.

Run `node replay.mjs` in this directory to reproduce the scorecards from normalized outcomes and charges. With TypeScript 5.9.3 available, run `node check.mjs` and `node sensitivity.mjs` for fixture, edit and negative control checks. No runtime changes.
