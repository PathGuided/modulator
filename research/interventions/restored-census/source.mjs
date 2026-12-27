import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../../../',import.meta.url));
export const anchor = '504650f8fbef3025425a8e52ecb7c7f80b93d2c6';
export const git = (...args)=>execFileSync('git',['--no-replace-objects',...args],
  {cwd,encoding:'utf8',stdio:'pipe',maxBuffer:32*1024*1024});
export const blob = (rev,path)=>git('cat-file','blob',rev+':'+path);
async function load(ref,file,hash) {
  const source = blob(ref,'research/interventions/'+file);
  assert.equal(createHash('sha256').update(source).digest('hex'),hash);
  return import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
}
// Only the two pinned research controls are imported. All historical
// worktree materials are read as inert text.
export const {capture,receipt} = await load('bb05d9cd39b65486f018a9d712d90010d7e2a294',
  'review-baseline/entry.mjs','630f5b12de972bafeacb0e5e61208d146af949a8a6e2359fe9f02b7162e0e97d');
export const {place} = await load('047d0d1c254c8caa0f3691d4b7164da42c3b92b5',
  'review-at-read/attach.mjs','61f8d06dc1e38d66273020eba41ce604e8ec68233beee79377864a6bbaae7203');

export function isolate([rev,path,line,next=line]) {
  const commit = git('rev-parse',rev+'^{commit}').trim();
  git('merge-base','--is-ancestor',commit,anchor);
  const base = blob(commit+'^',path);
  const edit = blob(commit,path).split('\n')[next-1];
  const rows = base.split('\n');
  const current = rows[line-1];
  assert.ok(current && edit && current!==edit && !base.includes('\0'));
  rows[line-1] = edit;
  return {base,entry:rows.join('\n'),current,edit,path,line};
}
export const calibration = [
  ['0c46fbbf','src/detectors/stack-signal.mjs',5],
  ['7e3d7559','src/harness/session.mjs',13],
];
