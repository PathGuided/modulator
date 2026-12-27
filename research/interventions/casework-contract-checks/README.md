# Casework checks for the witness

Modulator's witness writes up to three probes by hand. [Casework](https://github.com/PathGuided/casework) can vary one input of a command (`check boundary`, `optional-dir`, `integers`), several named inputs together (`combinations`) or the members of a group (`isolate`), and report a reproducible counterexample. Earlier Casework trials ([build comparisons](../../trials/casework-builds.md)) only tested its data commands. This idea tests its checks.

## What failure did you observe, and where is the evidence?

Saved builds by HY4.1 Flash and Muse Ember 1.1 on private development tasks often fail hidden acceptance checks of exactly these kinds. In an offline scan, 168 failing sessions failed at least one such check: an inclusive limit (a report capped at 99 problems where the task requires a truncation row as the 100th), a missing instead of an empty folder, one failed write that loses another record, or several rules on one input.

## Which concept might explain the failure?

Witness probes are single examples chosen by reading the code. A failure that appears only at one boundary value or in one combination of inputs is easy to miss with three examples, and systematic input variation is the usual remedy in property-based and combinatorial testing.

## What exactly changes for the agent, at what moment, and what stays fixed?

In the treatment, the witness has the `casework` executable on `PATH`, and its instructions gain three lines naming the checks and asking it to save each finding as a probe (trial branch `exp/witness-casework`, variable `TRIAL_WITNESS_CASEWORK`). The witness model, the task, the probe limit and the two-signal replay stay the same. A risk named in advance: a witness can write a weak Casework command that reports a pass on broken code.

## What improvement do you predict? Where could the same intervention cause harm?

Predicted: the witness flags more of the failing builds. Harm: more flags on builds that pass, and longer, costlier checks.

## Trials

- [witness-saved-builds](trials/witness-saved-builds/plan.json): `modulator witness` on 12 saved failing builds and 6 passing builds, with and without Casework, HY4.1 Flash and Muse Ember 1.1 as witness models.

  [Result](trials/witness-saved-builds/result.json): incomplete. The operator stopped the trial after the 72 HY4.1 checks and before the 72 Ember checks, so the rule cannot be applied. Known charges were $1.12.

  Observed before the stop and not scored: with Casework, HY4.1 flagged 22 of 24 failing-build checks against 18 without it, and 5 of 12 passing-build checks against 10. It ran a Casework check, not only help, in 35 of 36 checks. Each confirmed probe from a failing build was also run on a passing build of the same task. In both arms, 11 failing-build flags had at least one probe that passed on the passing build. Most other probes also failed there, so they tested behavior the hidden grader does not check. These observations suggest Casework may reduce flags on passing builds more than it increases specific flags on failing ones. A new plan would need both witness models to test that.
