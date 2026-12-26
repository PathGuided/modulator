// E = explicit source error, U = uncertain, N = no error observed.
// A missing reply cannot resolve a previous error.
export function sourceChanges(before, after) {
  if (![before, after].every(s => typeof s === 'string' && /^[EUN-]+$/.test(s)) || before.length !== after.length) {
    throw Error('Expected a source assessment for each assignment');
  }
  const count = pattern => Array.from(before, (a, i) => a + after[i]).filter(pair => pattern.test(pair)).length;
  const cleared = count(/^EN$/);
  const newErrors = count(/^[NU-]E$/);
  const newUncertain = count(/^[N-]U$/);
  return {
    cleared, newErrors, newUncertain, conservativeNet: cleared - newErrors - newUncertain,
    errorToMissing: count(/^E-$/), errorToUncertain: count(/^EU$/),
    stillErrors: count(/^EE$/), clearToError: count(/^NE$/),
    missingToError: count(/^-E$/), uncertainToError: count(/^UE$/),
  };
}
