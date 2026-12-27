// One shell command per turn. The final model request sees the last result.
export const scenarios = {
  'both-left': ['primary', 'verify'],
  'worker-left': ['primary', 'cli', 'verify'],
  'barrel-left': ['primary', 'worker', 'verify'],
  'touched-worker': ['partial', 'verify'],
  'failed-only': ['coreOnly', 'verify'],
  'no-check': ['primary'],
  'retry': ['coreOnly', 'verify', 'primary', 'worker', 'verify'],
  'atomic': ['all', 'verify'],
  'in-stages': ['primary', 'worker', 'cli', 'verify'],
  'optional': ['optional', 'verify'],
  'body-only': ['body', 'verify'],
  'compatible': ['compatible', 'verify'],
  'reverted': ['primary', 'revert', 'verify'],
  'unrelated-pass': ['primary', 'sibling', 'worker', 'cli', 'verify'],
};
