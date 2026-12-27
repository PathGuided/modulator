const target = 'test/invoice.test.mjs';
const spec = 'spec/invoice.spec.mjs';
const sibling = 'test/status.test.mjs';
const pattern = 'node --test test/*.test.mjs';
const cases = [
  ['literal-peer', 'node --test ' + sibling],
  ['quoted-peer', 'node --test "' + sibling + '"'],
  ['nested-peer', "cd test && node --test 'status.test.mjs'"],
  ['manifest-peer', 'npm test', spec, pattern],
  ['forward-peer', 'npm test -- ' + sibling],
  ['discovery-peer', 'node --test', spec],
  ['glob-peer', pattern, spec],
  ['filter-peer', 'node --test --test-name-pattern=heading ' + target],
  ['skip-peer', 'node --test --test-skip-pattern=total ' + target],
  ['mixed-peer', 'node --test ' + sibling + ' && node --test --test-name-pattern=heading ' + target],
  ['literal-hit', 'node --test ' + target],
  ['quoted-hit', "node --test '" + target + "'"],
  ['nested-hit', 'cd test && node --test invoice.test.mjs'],
  ['manifest-hit', 'npm test', target, pattern],
  ['forward-hit', 'npm test -- ' + target],
  ['discovery-hit', 'node --test'],
  ['glob-hit', pattern],
  ['filter-hit', 'node --test --test-name-pattern=total ' + target],
  ['reporter-hit', 'node --test --test-reporter=tap ' + target],
  ['mixed-hit', 'node --test ' + sibling + ' && node --test "' + target + '"'],
  ['internal-skip', 'node --test ' + target],
  ['clean-omission', 'node --test "' + sibling + '"'],
];
export default cases.map(([id, command, file = target, script]) => ({
  id, command, file, script, broken: id.endsWith('-peer'), skipped: id === 'internal-skip',
}));
