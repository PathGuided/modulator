# Does the witness catch fall as hidden failures run out?

Retrospective offline check · saved runs of the one-pass and two-pass witness studies on HY4.1 Flash builds · no model calls

**Problem.** A stopping rule based on catch needs the catch to be high while a build still fails the hidden grader and low once it passes.

**Intervention.** None was run. The check compared the number of verified counterexamples per pass with the hidden grader's verdict on the same build.

**Evidence.** Verified counterexamples fired on five of six builds that already passed the hidden grader. The second pass caught nothing on two builds that still failed and caught four on one that passed. A related idea, aiming the next probes at the spec section of the defect just fixed (adaptive cluster sampling), had the same weakness: the check that still failed sat in a section a witness had hit in two of four cases. Cost $0.

**Decision.** Retire both. Witness counterexamples and hidden-grader failures overlap too little for the catch to estimate what is left. Revisit only with a witness whose findings match hidden failures more closely.
