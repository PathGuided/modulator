// Some tests take `pi` off PATH. Where Pi is installed only globally, its library is then found with
// `npm root -g`, so a script named `npm` on that PATH gives the answer. A local install needs neither.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Put that script into `bin`, for the Pi package `piAgent`. */
export function answerNpmRoot(bin, piAgent) {
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho '${join(piAgent.getPackageDir(), '..', '..')}'\n`, { mode: 0o755 });
}
