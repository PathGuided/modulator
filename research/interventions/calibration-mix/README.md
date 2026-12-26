# Does catching injected faults predict which agent errors a check will catch?

**Hold any decision to skip review based on aggregate fault detection.** In [two retrospective comparisons](trials/fault-mix/history.md), the checks caught 85% and 50% of the deliberately introduced mistakes. They missed every observed wrong proposal. Those mistakes preserved the properties being checked.

Run `node research/interventions/calibration-mix/replay.mjs --check` from the repository root to reproduce the [counts](trials/fault-mix/evidence.json) offline.
