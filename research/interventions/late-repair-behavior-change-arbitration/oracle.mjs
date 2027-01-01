// 6-check oracle step parser & F0 delta helper for Study 36 / Trial 3B (`late-repair-behavior-change-arbitration`)

export function parseOracleSteps6(output) {
  const m = /ORACLE_STEPS_6=([01]{6})/.exec(String(output ?? ''));
  if (!m) return null;
  return [...m[1]].map((ch) => ch === '1');
}

export function compareAgainstF0(f0ExpectedSteps = [], actualSteps = null) {
  const f0ChecksPassed = f0ExpectedSteps.filter(Boolean).length;
  if (!Array.isArray(actualSteps) || actualSteps.length !== f0ExpectedSteps.length) {
    return {
      f0ChecksPassed,
      finalChecksPassed: 0,
      recoveredChecks: 0,
      lostChecks: f0ChecksPassed,
    };
  }
  let finalChecksPassed = 0;
  let recoveredChecks = 0;
  let lostChecks = 0;
  for (let i = 0; i < f0ExpectedSteps.length; i += 1) {
    const wasOk = Boolean(f0ExpectedSteps[i]);
    const nowOk = Boolean(actualSteps[i]);
    if (nowOk) finalChecksPassed += 1;
    if (!wasOk && nowOk) recoveredChecks += 1;
    if (wasOk && !nowOk) lostChecks += 1;
  }
  return {
    f0ChecksPassed,
    finalChecksPassed,
    recoveredChecks,
    lostChecks,
  };
}
