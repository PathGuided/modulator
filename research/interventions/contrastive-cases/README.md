# Contrastive cases

The [large Go build trial](../executable-witness/trials/large-oss-go-compound/result.json) recorded a dry-run precedence error in all eight builds. A second check might repeat the same mistake if both checks use examples where two competing rules agree.

Schwartz and Bransford studied how comparing [contrasting cases](https://doi.org/10.1207/s1532690xci1604_4) helped students notice distinctions. We borrow the idea for test selection. Its effect on coding agents is an open question.

Before choosing regression tests, ask the agent to change one input so a different rule takes priority. Allow larger changes when needed. For example, dry runs could bypass a write lock while still respecting a stale-input check. A pair that toggles staleness with the lock held can expose both an overly strict implementation and an overly permissive fix.

The [branch precedence trial](trials/branch-precedence/plan.json) compares this prompt with silence and general advice. Every arm sees the same contract and two versions of the same method. The [grader](trials/branch-precedence/screen.mjs) checks expected outputs and runs the tests against both versions. Any pair that catches both defects with correct expectations passes. Six tasks permit a one-flag contrast. The last two require broader changes and could reveal harm from concentrating on nearby inputs.

## First result

[All 48 answers passed](trials/branch-precedence/result.json), including every attempt on `archive` and `sync`. Both models already caught every defect without advice, so this screen could detect harm but had no room to measure improvement. Hold the reminder for both models. A follow-up could show only the existing implementation and ask the agent to anticipate a faulty repair.
