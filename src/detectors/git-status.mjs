import { detectorResult, isCancelledOrTimedOut } from './helpers.mjs';

// Short status and porcelain v1 share the leading XY columns. Restrict
// recognition to a standalone status command, never arbitrary shell output.
const command = /^git[ \t]+status[ \t]+(?:--short|-s|-sb|-bs|--porcelain(?:=v1)?)$/;
const dirty = /^(?:\?\?|[MADRCUT][MADRCUT ]| [MADRCUT]) [^\r\n]+$/m;

export const GIT_STATUS_CHANGES = Object.freeze({
  name: 'git_status_changes',
  description: 'A successful short Git status reports a tracked change or an untracked file.',
  events: ['tool_result'],
  supportsExpect: false,
  run(event) {
    return detectorResult(event.tool === 'bash' && !event.is_error &&
      !isCancelledOrTimedOut(event) && event.exit_code === 0 &&
      command.test(event.command?.trim()) &&
      dirty.test(event.output_excerpt ?? ''));
  },
});
