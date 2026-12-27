import {
  normalizeRelPath,
  runWorkspaceTestSuite,
  applyFilePatch,
} from '../second-look-interface-cone/workspace.mjs';
import { computeUnifiedGitDiff } from '../second-look-interface-cone/cone.mjs';

export {
  normalizeRelPath,
  runWorkspaceTestSuite,
  applyFilePatch,
  computeUnifiedGitDiff,
};

export function gradeBlackboxWorkspace(task, liveFiles, { finished = true } = {}) {
  const baseFiles = task.files;
  const pubTestPath = Object.keys(baseFiles).find((k) => k.startsWith('test/'));
  const gradedFiles = { ...liveFiles };
  for (const [k, v] of Object.entries(baseFiles)) {
    if (k.startsWith('test/')) gradedFiles[k] = v;
  }

  const changedAny = Object.keys(baseFiles).some((k) => !k.startsWith('test/') && gradedFiles[k] !== baseFiles[k]);
  if (!changedAny) {
    return { pass: false, failureKind: 'unmodified_or_turn_exhausted', detail: 'No source files were modified' };
  }

  const pubRes = runWorkspaceTestSuite(gradedFiles, baseFiles[pubTestPath], 1500);
  if (pubRes.exitCode !== 0) {
    if (pubRes.timedOut) return { pass: false, failureKind: 'vm_timeout', detail: pubRes.firstFailure };
    if (/^RuntimeError:|SyntaxError:|TypeError:|ReferenceError:/i.test(pubRes.output)) {
      return { pass: false, failureKind: 'runtime_or_syntax_error', detail: pubRes.firstFailure };
    }
    return {
      pass: false,
      failureKind: finished ? 'customer_trace_unresolved' : 'unmodified_or_turn_exhausted',
      detail: pubRes.firstFailure,
    };
  }

  const hidRes = runWorkspaceTestSuite(gradedFiles, task.hiddenAuditTest, 1500);
  if (hidRes.exitCode !== 0) {
    if (hidRes.timedOut) return { pass: false, failureKind: 'vm_timeout', detail: hidRes.firstFailure };
    if (/^RuntimeError:|SyntaxError:|TypeError:|ReferenceError:/i.test(hidRes.output)) {
      return { pass: false, failureKind: 'runtime_or_syntax_error', detail: hidRes.firstFailure };
    }
    return { pass: false, failureKind: 'cross_module_invariant_miss', detail: hidRes.firstFailure };
  }

  return { pass: true, failureKind: null, detail: null };
}
