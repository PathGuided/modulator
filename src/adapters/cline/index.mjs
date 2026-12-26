// The adapter for Cline. It runs the hook code of the Claude Code adapter with the settings below.
// Pure Node >=22.19 ESM, zero external dependencies.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildClaudeCodeAdapterCapabilities } from '../claude-code/adapter.mjs';

export { readClineToolEvents } from './observations.mjs';

const HAS_TIME_LIMIT = 'Cline already stops a command after 30 seconds';
const HAS_OUTPUT_LIMIT = 'Cline already limits command output';
/** Bundled rules that the adapter turns off, with the reason. */
export const CLINE_BUILT_IN_RULES = Object.freeze({
  'limit-command-time': HAS_TIME_LIMIT,
  'limit-root-search-time': HAS_TIME_LIMIT,
  'limit-test-time': HAS_TIME_LIMIT,
  'offload-large-output': HAS_OUTPUT_LIMIT,
  'shell-output-compact': HAS_OUTPUT_LIMIT,
  'batch-calls': 'the adapter does not observe which calls ran in one batch',
});

export const CLINE_HOST = Object.freeze({
  id: 'cline',
  name: 'Cline',
  envPrefix: 'CLINE_MODULATOR',
  modelChecks: false,
  disabledAutomaticRules: CLINE_BUILT_IN_RULES,
  projectDir: () => null, // The `cwd` of every event is the project.
  sessionCapabilities: () => ({}),
  /** The plugin sends one payload for each Cline event. A call with several commands is several events. */
  readEvents: ({ events = [{}], ...payload }) => events.map((event) => ({ ...payload, ...event })),
});

export const buildClineAdapterCapabilities = (options = {}) =>
  buildClaudeCodeAdapterCapabilities({ ...options, host: CLINE_HOST });

/** Write a plugin file that loads the plugin of this installation. Cline does not find a default export that comes from another file. */
export function writeClinePlugin(file) {
  if (typeof file !== 'string' || !isAbsolute(file)) throw new TypeError('The plugin file must be an absolute path');
  mkdirSync(dirname(file), { recursive: true });
  const plugin = fileURLToPath(new URL('./plugin.js', import.meta.url));
  writeFileSync(file, `// Loads Modulator. Written by the command from \`modulator init\`.\nexport { modulator as default } from ${JSON.stringify(plugin)};\n`);
}
