const clients = ['mobile', 'print'];
const a = 'checks/mobile.test.mjs', b = 'checks/print.test.mjs';
const both = a + ' ' + b;
const dual = '--test-reporter=spec --test-reporter-destination=stdout --test-reporter=tap --test-reporter-destination=stderr';
const cases = [
  ['tap-separated', '--test-reporter tap'],
  ['junit-attached', '--test-reporter=junit'],
  ['spec-quoted', '--test-reporter "spec"', '"' + b + '" ' + a],
  ['dot-separated', '--test-reporter dot'],
  ['destination', '--test-reporter=spec --test-reporter-destination stdout'],
  ['paired', dual],
  ['one-file', '--test-reporter junit', a, true],
  ['one-quoted', '--test-reporter=dot', '"' + a + '"', true],
  ['other-file', '--test-reporter=tap', b],
  ['other-destination', '--test-reporter tap --test-reporter-destination=stderr', b],
  ['include', '--test-reporter=tap --test-name-pattern=metadata', both, true],
  ['exclude', '--test-skip-pattern threshold --test-reporter spec', both, true],
  ['only', '--test-reporter=dot --test-only', both, true],
  ['paired-exclude', dual + ' --test-skip-pattern=threshold', both, true],
  ['path-value', '--test-name-pattern ' + b, a, true],
  ['regex-value', '--test-reporter junit --test-name-pattern="^metadata "', both, true],
  ['selected-one', '--test-name-pattern="threshold mobile" --test-reporter=tap', both, true],
  ['skipped-one', '--test-reporter spec --test-skip-pattern="threshold print"', both, true],
  ['shard', '--test-shard=1/2 --test-reporter=tap'],
  ['productive-filter', '--test-reporter=spec --test-name-pattern=threshold'],
  ['productive-skip', '--test-skip-pattern=metadata --test-reporter=tap'],
  ['concurrency', '--test-concurrency=1 --test-reporter=spec'],
  ['plain-quoted', '', '"' + a + '"', true],
  ['plain-both', '', both],
];
export default cases.map(([id, flags, paths = both, broken = false]) => ({
  id, command: ['node --test', flags, paths].filter(Boolean).join(' '), clients, broken,
  only: id === 'only', pathTitle: id === 'path-value',
}));
