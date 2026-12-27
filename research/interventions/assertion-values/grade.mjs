// Score only what a reader could see. A literal inequality in Node's
// diagnostic is sufficient even if both structured fields were dropped.
export function grade(preview, expected) {
  const names = new Set();
  const pairs = new Set();
  let wrong = false;
  const lines = preview.replace(/^\[L\d+\] /gm, '').split('\n');
  let current;
  function record(actual, wanted) {
    if (current?.pair?.[0] !== Number(actual) || current?.pair?.[1] !== Number(wanted)) wrong = true;
    else pairs.add(current.name);
  }
  for (const [i, line] of lines.entries()) {
    const title = /^not ok \d+ - (.+)$/.exec(line);
    if (title) {
      current = expected.find(row => row.name === title[1]);
      if (current) names.add(current.name);
      continue;
    }
    if (/^(?:ok |# Subtest: |\[compacted: |  \.\.\.)/.test(line)) current = undefined;
    const mismatch = /^    (-?\d+) !== (-?\d+)$/.exec(line);
    if (mismatch) record(mismatch[1], mismatch[2]);
    const wanted = /^  expected: (-?\d+)$/.exec(line);
    const actual = /^  actual: (-?\d+)$/.exec(lines[i + 1]);
    if (wanted && actual) record(actual[1], wanted[1]);
  }
  const missing = expected.filter(e => !names.has(e.name)).length;
  const absent = expected.filter(e => e.pair && !pairs.has(e.name)).length;
  return { mark: wrong || missing || absent ? 'F' : 'P', missing, absent, wrong };
}
