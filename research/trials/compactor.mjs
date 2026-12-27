// Keep historical control arms on their original harness code. Relative
// imports in the newer compactor still use this checkout's test parsers.
import { execFileSync } from 'node:child_process';

const revisions = {
  original: '4065abe32a6ffe0a1207972d6ace1504fdfe2168',
  freshness: '4440002865e80bff4a21e4bf65993f2a9d674a17',
  declarations: '434cb8b4b8f8379d9e4292673135521f716964da',
  repeated: 'dd92b8dffc49196cc5f365890012dbdb0299967b',
};

export function studyCompactor(study) {
  if (!Object.hasOwn(revisions, study)) throw new Error('Unknown compaction study');
  const file = 'src/harness/compaction.mjs';
  const url = new URL('../../' + file, import.meta.url);
  const code = execFileSync('git', ['show', revisions[study] + ':' + file], {
    cwd: import.meta.dirname, encoding: 'utf8',
  }).replace(/from '(\.\.[^']+)'/g, (_, path) => "from '" + new URL(path, url) + "'");
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}
