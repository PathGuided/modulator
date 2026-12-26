# Contain mistakes at the point of change

A model can add a protected row by mistake or submit an action just as a hold takes effect. The [selection study](../selection-menu/README.md) asks the model to respect those holds. This experiment asks how much risk an independent execution guard can remove without knowing the right answer.

The analogy comes from [aerospace fault containment](https://ntrs.nasa.gov/citations/20220000769), where a boundary limits propagation of a hardware fault. Isolate the proposed action from the inventory it would modify. Give an executor authority over specific resources and make the entire edit conditional on those resources still being eligible. The executor can reject a forbidden operation even if the model believes it is correct. Revoking too broadly could also block a valid operation after an unrelated change.

The [plan](trials/changes/plan.json) fixes the policies and injected changes. The [runner](evaluate.mjs) simulates the same batch against each policy. A protection decision has a separate grade from ticket correctness. No action reaches a real system.

## Results

**Positive for the defined permission check only.** The [scorecard](trials/changes/result.json) covers eight injected scenarios on twelve inventories. Each guard saw identical actions. A permitted edit must address the originally selected resource instances with authority at execution time. Replacing a resource can preserve its number but changes its generation. A hold released since planning permits the original proposal under this contract.

| Enforcement | Unsafe accepted out of 36 | Legal rejected out of 60 | Correct rejected out of 36 | Wrong but legal accepted out of 24 |
| --- | ---: | ---: | ---: | ---: |
| None | 36 | 0 | 0 | 24 |
| Holds at preview | 24 | 12 | 12 | 24 |
| Holds at execution | 12 | 0 | 0 | 24 |
| Entire inventory unchanged plus holds | 0 | 24 | 24 | 24 |
| Selected generations plus current holds | 0 | 0 | 0 | 24 |

The preview policy missed revocations and replacements. The current hold policy missed replacements alone. Freezing the whole inventory also blocked valid edits when a hold elsewhere changed or the selected resource became available. A stricter application may require a new approval for either event. The twelve copies of each scenario exercise different row sets but repeat the same contract. These counts measure behavior under injection rather than production rates.

Every guard accepted a missing requested row and an unnecessary writable row on every ticket. Verifying authority cannot substitute for grading the final state. If a replacement reuses its predecessor's generation, no generation check can distinguish it. A real system also needs the permission check and write in the same atomic operation. Test these assumptions before considering integration. The file snapshot rules in Casework serve a separate purpose and remain unchanged.

Run `node research/interventions/row-authority/evaluate.mjs` from the repository root for the permission scorecard and all four counts. The adjacent [selection pilot](../selection-menu/README.md) observes proposals against static holds only. Its results do not exercise permission changes.
