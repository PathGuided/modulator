# Put each distant rule next to the rule it changes

On one development task, a package validator, the hidden grader rejected 24 of 26 saved builds from two models, and every earlier review, witness and repair method left it there. Ten of the 24 fail the same assertion. The specification states a limit of 100 problems in one section. An exception to how that limit counts is stated 47 lines earlier, in the section about packages that change during validation. The builds implement the limit as its own section describes it. The exception is explicit; it is only far from the rule it changes.

Display designers call this the [proximity compatibility principle](https://doi.org/10.1518/001872095779049408): information that has to be combined in the head should sit close together on the display, and separating it costs errors. The evidence is for people reading instruments and graphs. Treating a specification as a display read by a model is an analogy.

Before the build, one model call reads the numbered specification and lists pairs of lines: a rule, and a line at least 15 lines away that changes how that rule must be implemented. A script then copies each changing line, word for word, under the rule it changes, marked "Also applies here" with the heading it came from. Nothing in the specification is removed or reworded, so the call cannot drop a requirement; it can only link two lines that do not belong together. The builder, its prompt, its tools and the grader stay fixed. There is no second session.

The prediction is more accepted builds on specifications whose rules interact across sections. In a check without any build, each of two models listed the pair above among its first three of 25, for about half a cent. Possible harms: a wrong link sends the builder to apply a rule where it does not belong, the notes lengthen an already long specification, and the notes may pull attention from rules that have none.

## Result

Copied lines alone did not help. On Muse Ember 1.1 [no annotated build was accepted](trials/validator-screen-ember/result.json) against one of three original builds, and on HY4.1 Flash [no build was accepted in either arm](trials/validator-screen-hy41/result.json). The annotated Ember builds had the exception directly under the limit and still counted rows toward the limit before dropping them. Adding two [worked boundary cases](trials/validator-examples-ember/result.json) per pair did not help either, although 48 of the 50 cases state the correct result. The idea is retired as tested for both models.

The pair-listing step is kept: [factorial grids](../factorial-grids/README.md) use the same pairs and state every combination of levels around the boundary.

