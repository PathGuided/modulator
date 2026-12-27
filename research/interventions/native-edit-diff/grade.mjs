import { isDeepStrictEqual } from 'node:util';

export function exact(expected, files) {
  return isDeepStrictEqual(expected, files);
}
