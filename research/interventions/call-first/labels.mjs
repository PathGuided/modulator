import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Replay can also use the labelled-tree helpers from a separate checkout.
const study = process.env.CONE_STUDY_DIR
  ? pathToFileURL(join(process.env.CONE_STUDY_DIR, 'oracle.mjs'))
  : new URL('../cone-locality/oracle.mjs', import.meta.url);
export const { callers, visible } = await import(study);
export const { snapshot } = await import(new URL('trees.mjs', study));
