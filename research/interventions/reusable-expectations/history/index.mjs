import { cases as commands } from './commands.mjs';
import { cases as review } from './review.mjs';
import { cases as config } from './config.mjs';

export const cases = [...commands,...review,...config];
