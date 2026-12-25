# Clipping-gated adaptive polyclonal witness escalation

Uses signal-processing clipping detection: escalates to a second orthogonal witness family only when Pass-1 witness hits the `MAX_WITNESSES` ceiling (`w1 == 3`), avoiding extra cost on clean builds that produce zero or 1-2 probes.
