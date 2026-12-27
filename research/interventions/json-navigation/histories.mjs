import { execFileSync } from 'node:child_process';

export const sourcePath = 'packs/universal/pack.json';
export const histories = {
  h01: {
    change: '91f946f4',
    goal: 'We are extending the existing guard for test and lint commands to inline scripts. Before we update its description, which trigger and timeout does the guard use now?',
    fields: ['when.detector', 'do.change.params.seconds'],
    targets: ['limit-test-time'],
  },
  h02: {
    change: '0b1a2715',
    goal: 'We are broadening model exclusions. For every rule restricted exclusively to the review role that already lists excluded model patterns, identify the trigger and expected follow-up detectors. Exclude rules shared with other roles.',
    fields: ['when.detector', 'expect.detector'],
    targets: ['trace-callers', 'review-live-probe', 'triage-findings', 'trace-test-flaw'],
  },
  h03: {
    change: '31ff738b',
    goal: 'We want to change how often the agent is nudged after using just one tool per turn. What triggers the reminder now and what are its current session cap and cooldown?',
    fields: ['when.detector', 'limit.per_session', 'limit.cooldown_turns'],
    targets: ['batch-calls'],
  },
  h04: {
    change: '02d56d39',
    goal: 'We are revising the refusal shown when a check passed earlier and subsequently failed. Which trigger, expected recovery detector and session cap does that rule currently use?',
    fields: ['when.detector', 'expect.detector', 'limit.per_session'],
    targets: ['green-checkpoint'],
  },
  h05: {
    change: '3b786de6',
    goal: 'We may opt out of the reminder to examine unread changes after tests pass. Which trigger and minimum size are configured, and does ignoring it block review?',
    fields: ['when.detector', 'when.params.min_lines', 'if_ignored.blocks_review'],
    targets: ['inspect-diff'],
  },
  h06: {
    change: '8c5aa948',
    goal: 'We want to change what an agent is told after an incomplete write. First compare every rule tagged recovery so we can preserve the other recovery checks. Which trigger and expected detector pair belongs to each?',
    fields: ['when.detector', 'expect.detector'],
    targets: ['edit-mismatch', 'missing-path', 'recover-truncated-write'],
  },
};

export function snapshot(change, parent = true) {
  if (!/^[a-f0-9]{8}$/.test(change)) throw new Error('Expected public commit prefix');
  return execFileSync('git', ['show', change + (parent ? '^:' : ':') + sourcePath],
    { cwd: import.meta.dirname, encoding: 'utf8' });
}

export function request({ goal, fields }) {
  return goal + ' Return only a JSON array with one object per matching rule. Use these literal keys with the current JSON values: ' +
    fields.join(', ') + '.';
}
