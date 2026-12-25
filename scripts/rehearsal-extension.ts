// Load the real extension through Pi so it resolves the same host packages.
// Keep self-review in process even when temporary executables cannot run.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createModulatorExtension } from '../extensions/modulator.ts';

export default createModulatorExtension({
  reviewRunner() {
    appendFileSync(join(process.env.MODULATOR_STATE_DIR!, 'reviews'), 'x');
    return { verdict: 'pass', findings: [], summary: 'Stand-in review.' };
  },
});
