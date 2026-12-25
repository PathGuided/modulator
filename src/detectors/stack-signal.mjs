// The adapter interprets local files. A replay needs only the signal IDs.
import { detectorResult, isCancelledOrTimedOut } from './helpers.mjs';

export const STACK_SIGNAL = Object.freeze({
  name: 'stack_signal',
  description: 'A successful file operation has evidence for a particular stack behavior in its owning project.',
  events: ['tool_result'],
  supportsExpect: false,
  params: {
    signal: { type: 'enum', values: [
      'go-generate', 'prisma-client',
      'typescript-safety', 'rust-error', 'next-boundary',
    ], required: true },
  },
  run(event, _state, params) {
    const signals = event.observations?.facts?.stack_signals;
    return detectorResult(Boolean(
      event.path && ['read', 'edit', 'write'].includes(event.tool) &&
      !event.is_error && !isCancelledOrTimedOut(event) &&
      (event.exit_code == null || event.exit_code === 0) &&
      Array.isArray(signals) && signals.includes(params?.signal)
    ));
  },
});
