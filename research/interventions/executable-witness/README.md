# Two-signal cross-family executable witness

An independent model (usually from a second model family) inspects uncommitted changes in a disposable copy and writes up to three small executable probes targeting concrete specification violations. Modulator replays each probe in a fresh disposable copy, drops any probe that passes or fails to load/compile, delivers only confirmed behavioral counterexamples non-coercively to the builder, and replays the frozen probes once after repair.

Shipped as `--modulator-witness` / `--witness` (including `self` and `init --witness auto`).
