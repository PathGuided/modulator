import {
  normalizeRelPath,
  runWorkspaceTestSuite,
  applyFilePatch,
  gradeWorkspace,
} from '../phase-adaptive-reasoning-controller/workspace.mjs';
import { computeBoundedUnifiedDiff } from './ledger.mjs';

export {
  normalizeRelPath,
  runWorkspaceTestSuite,
  applyFilePatch,
  gradeWorkspace,
  computeBoundedUnifiedDiff,
};

export function buildPreCompactionState(task) {
  const baseFiles = structuredClone(task.files);
  const liveFiles = structuredClone(task.files);
  const pubTestPath = Object.keys(baseFiles).find((k) => k.startsWith('test/'));
  if (!pubTestPath) throw new Error(`${task.id}: missing test/ file`);

  const preMessages = [{ role: 'user', content: task.prompt }];
  let seq = 1;

  for (const step of task.preHistorySteps) {
    const id = `pre_tc_${seq++}`;
    preMessages.push({
      role: 'assistant',
      content: [
        ...(step.thought ? [{ type: 'thinking', thinking: step.thought }] : []),
        { type: 'toolCall', id, name: step.tool, arguments: step.args },
      ],
    });

    let text = '';
    let isError = false;
    let exitCode;

    if (step.tool === 'list_files') {
      text = Object.keys(liveFiles).sort().join('\n');
    } else if (step.tool === 'read_file') {
      const p = normalizeRelPath(step.args.path);
      if (!Object.hasOwn(liveFiles, p)) throw new Error(`${task.id}: missing preHistory read_file ${p}`);
      text = liveFiles[p];
    } else if (step.tool === 'edit_file') {
      const p = normalizeRelPath(step.args.path);
      if (p.startsWith('test/')) throw new Error(`${task.id}: preHistory must not edit test/`);
      const cur = liveFiles[p];
      if (typeof cur !== 'string' || !cur.includes(step.args.target)) {
        throw new Error(`${task.id}: preHistory edit target missing in ${p}: ${String(step.args.target).slice(0, 60)}`);
      }
      liveFiles[p] = cur.replace(step.args.target, step.args.replacement);
      text = `Edited ${p} successfully.`;
    } else if (step.tool === 'run_tests') {
      const tr = runWorkspaceTestSuite(liveFiles, baseFiles[pubTestPath], 1500);
      exitCode = tr.exitCode;
      isError = exitCode !== 0;
      text = tr.output;
    } else {
      throw new Error(`${task.id}: unsupported preHistory tool ${step.tool}`);
    }

    preMessages.push({
      role: 'toolResult',
      toolCallId: id,
      toolName: step.tool,
      content: [{ type: 'text', text }],
      isError,
      ...(exitCode !== undefined ? { details: { exitCode } } : {}),
    });
  }

  return { baseFiles, liveFiles, preMessages };
}
