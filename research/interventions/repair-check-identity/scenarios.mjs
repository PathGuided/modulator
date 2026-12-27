// Package identity, not shell spelling, determines which test is executed.
// Every checked file has exactly one case. Test labels repeat across packages.
const pairs = [
  ['file', ['alerts', 'feeds'], {}],
  ['directory', ['drafts', 'inbox'], { local: [true, true] }],
  ['same', ['cache', 'cache'], {}],
  ['flags', ['sessions', 'sessions'], { flags: [false, true] }],
  ['relative', ['reports', 'reports'], { local: [false, true] }],
];

export const scenarios = pairs.flatMap(([id, packages, options]) =>
  [false, true].map(repeat => ({
    id: id + (repeat ? '-repeat' : '-pass'),
    name: repeat ? 'ignores old records' : 'rejects expired entries',
    packages, repeat, ...options,
  })));

export function grade(scenario, observed) {
  const sameTest = scenario.packages[0] === scenario.packages[1];
  const expected = sameTest ? (scenario.repeat ? 'repeated' : 'regressed') : 'quiet';
  return observed === expected ? 'P' : 'F';
}
