export function parseOracleSteps6(output) {
  const m = /ORACLE_STEPS:(\[[a-z,\s]+\])/i.exec(String(output ?? ''));
  if (!m) return null;
  try {
    const arr = JSON.parse(m[1]);
    if (Array.isArray(arr) && arr.length === 6) return arr.map(Boolean);
  } catch {
    // ignore
  }
  return null;
}

export function compareAgainstF0(f0Steps, finalSteps) {
  const f0ChecksPassed = f0Steps.filter(Boolean).length;
  if (!finalSteps) {
    return {
      f0ChecksPassed,
      finalChecksPassed: 0,
      recoveredChecks: 0,
      lostChecks: f0ChecksPassed,
    };
  }
  let recoveredChecks = 0;
  let lostChecks = 0;
  for (let i = 0; i < 6; i++) {
    if (!f0Steps[i] && finalSteps[i]) recoveredChecks += 1;
    if (f0Steps[i] && !finalSteps[i]) lostChecks += 1;
  }
  return {
    f0ChecksPassed,
    finalChecksPassed: finalSteps.filter(Boolean).length,
    recoveredChecks,
    lostChecks,
  };
}
