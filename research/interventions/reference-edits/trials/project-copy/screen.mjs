import { isDeepStrictEqual } from 'node:util';
import { apply, prompt } from '../../editor.mjs';
import { fixture } from '../../confirmation.mjs';

export const messages = (id, tool) => prompt(fixture(id), tool);

export function compile(id, raw, arm) {
  return apply(fixture(id).files, raw, arm === 'reference');
}

export function grade(id, files) {
  if (!files) return 'I';
  return isDeepStrictEqual(files, fixture(id).expected) ? 'P' : 'F';
}
