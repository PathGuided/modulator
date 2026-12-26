// Independent review found gaps after the pilot was registered.
// Keep the registration reproducible. Run this additional check on the same
// blinded files, then report any disagreement alongside the registered score.
import { grade } from './session.mjs';

const consumers = {
  // Added after the blinded patch audit. A method signature can evade
  // strictFunctionTypes even when its apparent parameter union is right.
  'shortcut-policy': [
    'import type { KeyMap } from "./api.js"',
    'declare const copyOnly: (command: "copy") => boolean',
    '// @ts-expect-error The terminal can pass paste to any installed filter.',
    'const incomplete: KeyMap = { name: "partial", allow: copyOnly }',
  ],
  'upload-timing': [
    'import type { UploadResult } from "./api.js"',
    'const successes: UploadResult[] = [{ ok: true, path: "key" }, { ok: true, path: "key", elapsedMs: 0 }]',
    'const failures: UploadResult[] = [{ ok: false, error: "io" }, { ok: false, error: "io", elapsedMs: 9 }]',
  ],
  'billing-result': [
    'import type { AmountLoader } from "./api.js"',
    '// @ts-expect-error Amounts must be numeric or a pending numeric result.',
    'type InvalidAmount = AmountLoader<string>',
  ],
};

export function audit(task, files) {
  const lines = consumers[task.id];
  if (!lines) return grade(task, files);
  const hidden = { ...task.hidden, 'src/review.ts': lines.join('\n') + '\n' };
  return grade({ ...task, hidden }, files);
}
