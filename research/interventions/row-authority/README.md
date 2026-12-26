# Contain mistakes at the point of change

A model can add a protected row by mistake or submit an action just as a hold takes effect. The [selection study](../selection-menu/README.md) asks the model to respect those holds. This experiment asks how much risk an independent execution guard can remove without knowing the right answer.

The analogy is fault containment. Isolate the proposed action from the inventory it would modify. Give an executor authority over specific resources and make the entire edit conditional on those resources still being eligible. The executor can reject a forbidden operation even if the model believes it is correct. Revoking too broadly could also block a valid operation after an unrelated change.

The [plan](trials/changes/plan.json) fixes the policies and injected changes. The [runner](evaluate.mjs) simulates the same batch against each policy. A protection decision has a separate grade from ticket correctness. No action reaches a real system.
