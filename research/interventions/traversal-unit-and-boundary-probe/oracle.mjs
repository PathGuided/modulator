// 6-check oracle step parser for Study 37 / Trial 3C (`traversal-unit-and-boundary-probe`)

export function parseOracleSteps6(output) {
  const m = /ORACLE_STEPS_6=([01]{6})/.exec(String(output ?? ''));
  if (!m) return null;
  return [...m[1]].map((ch) => ch === '1');
}

export function summarizeF0Steps(actualSteps = null) {
  if (!Array.isArray(actualSteps) || actualSteps.length !== 6) {
    return { f0ChecksPassed: 0, totalChecks: 6 };
  }
  return {
    f0ChecksPassed: actualSteps.filter(Boolean).length,
    totalChecks: 6,
  };
}
