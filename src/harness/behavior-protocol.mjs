// Optional build discipline for the unattended harness. Only the current run's
// v2 tool results can supply evidence. Nothing in the plan or report executes.
import { analyzeVerificationCommand, captureGitObservation, isGitDiffCommand } from '../adapters/pi/observations.mjs';
import { shouldActivateJuniorProtocol } from '../junior-protocol.mjs';
import { parseSpecMarkdown } from '../spec-parser.mjs';

const concrete = text => typeof text === 'string' && text.trim().length >= 8 && text.length <= 512;

export function buildProtocol(task, cwd) {
  const spec = parseSpecMarkdown(task);
  const hard = spec.difficulty === 'hard' || shouldActivateJuniorProtocol(spec);
  if (!hard && spec.difficulty === 'easy') return null;

  const ids = hard && spec.requirements.length ? spec.requirements.map(r => r.id) : ['TASK'];
  const labels = ids.join(' ');
  const planRequest = 'Before bash or edits, reply with only a JSON plan. Describe the intended scope and one concrete check or edge case per ID (8–512 characters each). ' +
    `Format: {"scope":"...","checks":{"${ids[0]}":"..."}}. Include exactly these IDs: ${labels}. Wait for acceptance.`;
  const inspect = 'Inspect the final patch with git diff HEAD and review new files before finishing.';
  const finishRequest = 'Inspect the affected code, keep the patch focused, then verify the final changes. ' +
    (hard ? inspect + ' ' : '') +
    'In the final report, map each ID to a passing test or compiler command run in this session. ' +
    `Write lines like "Checked ${ids[0]}: node --test" using the exact command without backticks. ` +
    `Each ID must appear once. Multiple IDs may share one command. Required IDs: ${labels}. ` +
    'Run each check on its own. If verification is impossible, write "Unverified: <reason>" on its own line to stop as blocked.';
  const evidence = new Map();
  let plan = null;
  let inspected = null;
  const revision = () => captureGitObservation(cwd).git?.diff_sha256;

  return {
    instructions: [hard && planRequest, finishRequest].filter(Boolean).join('\n'),
    get planning() { return hard && !plan; },
    currentRevision: revision,
    get summary() { return { level: hard ? 'hard' : 'medium', ids, plan }; },

    submit(text) {
      let value;
      try {
        value = JSON.parse(text);
      } catch {
        return planRequest;
      }
      const checks = value?.checks;
      if (!concrete(value?.scope) || !checks || typeof checks !== 'object' || Array.isArray(checks) ||
          Object.keys(checks).length !== ids.length || ids.some(id => !concrete(checks[id]))) {
        return planRequest;
      }
      plan = { scope: value.scope, checks };
      return null;
    },

    // A check that changes the tree cannot vouch for the final files. Capture
    // the start only for check commands. The adapter captures their end.
    before(command) {
      evidence.delete(command.trim());
      const check = analyzeVerificationCommand(command, { cwd });
      if (!check || check.escapedCheckout || check.checksMasked) return null;
      return revision();
    },

    after(command, before, event) {
      if (event?.type !== 'tool_result' || event.tool !== 'bash' || event.command !== command ||
          event.is_error || event.cancelled || event.timed_out || event.exit_code !== 0) return;
      const git = event.observations?.git;
      if (hard && isGitDiffCommand(command) && git?.diff_read_sha256) inspected = git.diff_read_sha256;
      if (!before || git?.diff_sha256 !== before) return;
      const run = event.observations.test_runs?.find(r => r.command === command.trim());
      if (run?.passed === true) evidence.set(run.command, { revision: before, turn: event.turn });
    },

    assess(report) {
      const digest = revision();
      if (!digest) return { problem: 'The full Git diff could not be read. Resolve that or report "Unverified: <reason>".' };
      const remaining = new Set(ids);
      const checks = [];
      for (const line of report.split(/\r?\n/)) {
        const match = /^Checked\s+([^:]+):\s*(.+)$/i.exec(line.trim());
        if (!match) continue;
        const command = match[2].trim();
        const receipt = evidence.get(command);
        if (receipt?.revision !== digest) {
          return { problem: 'No matching passing check on the current diff. ' + finishRequest };
        }
        const covered = match[1].trim().split(/[\s,]+/);
        for (const id of covered) {
          if (!remaining.delete(id)) return { problem: 'Unknown or duplicate check ID. ' + finishRequest };
        }
        checks.push({ ids: covered, command, turn: receipt.turn });
      }
      if (remaining.size) return { problem: `Missing evidence for ${[...remaining].join(' ')}. ${finishRequest}` };
      if (hard && inspected !== digest) return { problem: inspect };
      return { revision: digest, checks };
    },
  };
}
