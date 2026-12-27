import assert from 'node:assert/strict';
import { storeAndReference } from '../../../src/transforms/store-and-reference.mjs';
import { UNIVERSAL_BUILD_DETECTORS } from '../../../src/detectors/universal-build.mjs';

const offload = UNIVERSAL_BUILD_DETECTORS.find(d => d.name === 'output_over');
export const arms = ['stock','neutral','fit'];
export const notes = {
  stock:'[This is an extract. Read that file in parts to see the rest.]',
  neutral:'[This is an extract from the stored file.]',
  fit:'[Extract. The stored text fits one read. Ranges also work.]',
};
export function present(pointer, arm, complete) {
  const at = pointer.text.indexOf('\n');
  if (!complete || pointer.is_error || pointer.original_bytes > 48 * 1024 ||
      pointer.original_lines > 1900 || at < 0 || !pointer.text.startsWith(notes.stock + '\n', at+1)) {
    return pointer.text;
  }
  return pointer.text.slice(0,at+1) + notes[arm] + pointer.text.slice(at+1+notes.stock.length);
}
export function deliver(text, arm, complete) {
  const event = { type:'tool_result', tool:'read', is_error:false,
    output_bytes:Buffer.byteLength(text), output_lines:text.split('\n').length };
  if (!offload.run(event, {}, {kb:16, lines:300}).matched) return { content:text };
  const result = storeAndReference({ text, tool:'read' }, {}, { externalArtifactDir:'/artifacts', repoRoot:'/workspace' });
  const artifact = result.storage_instruction.suggested_external_path;
  const content = present(result, arm, complete);
  assert(artifact && content.includes(artifact) && Buffer.byteLength(content)<=4096);
  return { artifact, content };
}
