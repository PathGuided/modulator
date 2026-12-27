// Kilo Code plugin entrypoint. Install it with `kilo plugin <this folder>`, or name this file in `kilo.json`.
// Pure Node >=22.19 ESM, zero external dependencies.

import { createOpenCodePlugin } from '../opencode/adapter.mjs';
import { KILO_HOST } from './index.mjs';

export default { id: 'modulator', server: createOpenCodePlugin(KILO_HOST) };
