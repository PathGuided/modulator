# Stop a paired trial as soon as the outcome is clear

Paired trials in this catalog run every planned pair before anyone reads the result. Many end with no pair that differs, and each pair costs a model session. A rule that stops a trial early could save part of that spend.

Wald's [sequential probability ratio test](https://doi.org/10.1214/aoms/1177731118) decides between two rates after each observation and stops when the evidence crosses a boundary. Clinical trials use the same idea to stop for benefit or futility. The transfer is direct, since a paired trial is a sequence of binary outcomes, but the test was designed for long sequences.

Nothing changes for the agent. The trial runner would score each pair as it finishes: one test on the rescue rate among pairs whose control failed (10% against 40%), one on the break rate among pairs whose control passed (5% against 30%), both with a 5% false-alarm rate and 80% power. Tasks, arms and graders stay fixed.

The prediction was fewer sessions per decision with the same decisions. The harm would be a wrong early stop: retiring an idea that the full trial would have advanced.

The [replay on recorded trials](trials/recorded-comparisons/history.md) found little to save and one wrong stop. The idea is retired for trials of this size.
