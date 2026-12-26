# Show the product catalog before scheduling builds

An earlier build dependency pilot gave Ember the full graph in both conditions. It passed every task, and automatic expansion cost more. That left a practical question. Can we reduce the cost of choosing products by leaving the dependency graph with the scheduler?

[Progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/) defers secondary information until someone needs it. In this adaptation the model selects products and the scheduler uses the detailed graph. The model has one turn and cannot request additional detail.

Both arms see the full ticket, all target names in alphabetical order and the same list of cached targets. The control sees the prerequisite mapping and lists every required build. The tool arm sees a flat catalog that includes intermediate targets and distractors. It names the requested products. The [scheduler](screen.mjs) expands dependencies, skips cached branches and builds each shared target once.

The [pilot](pilot.mjs) uses eight new tickets. For example, a wind advisory still needs a sensor reading even when the summit model that also uses it is cached. The grader compares scheduled actions with a hand-written key. Any missing or extra action fails. Redundant product choices with no effect on the action set pass.

Compare cost per accepted plan and regressions on the same tickets. Hiding edges can make related products harder to distinguish. The two arms change both the information shown and who computes the dependencies. A saving would apply to that combination. Different tasks and graph sizes also limit comparisons with the earlier pilot. No builds execute.
