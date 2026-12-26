# Normalize performance measurements

The [diagnosis trial](../diagnosis-reset/trials/next-probe/result.json) left no room to improve unguided accuracy on short traces. Comparing mixed units across a build adds a source of error we can remove mechanically. Is the extra information worth its cost?

The [tool](screen.mjs) borrows two practices. Dimensional analysis keeps the time and memory scales separate, including [binary prefixes](https://physics.nist.gov/cuu/Units/binary.html) for memory. [Control charts](https://www.itl.nist.gov/div898/handbook/pmc/section3/pmc31.htm) put observations in relation to a reference. Here the reference is one baseline build. The rollout limits come from the task and have no statistical interpretation.

The control receives the original measurements. Before the agent assesses the candidate, the tool converts p95 latency to milliseconds and peak RSS to KiB. It shows both readings, their signed difference and the percentage change for every service. The tool receives no policy and selects no services. This tests conversion and change calculations together. A gain would leave their individual contributions unresolved.

The [pilot](pilot.mjs) has eight builds of 16 services each. A service blocks when either metric reaches both its absolute and relative increase limits. At a 5 ms and 10% policy, 50 ms rising to 55 ms blocks. A rise from 60 ms to 65 ms misses the percentage limit. A model could benefit from seeing both changes directly, or misread the longer rows and mix limits across metrics.

The tool preserves exact readings and differences. It rounds percentage changes down to four decimal places, so a near miss stays below a whole-percent limit. The grader independently cross-multiplies the raw values and compares the exact set of service names, ignoring order, duplicate entries, surrounding whitespace and JSON fences. These synthetic snapshots measure policy decisions. They cannot establish whether a real performance change exceeds measurement noise.
