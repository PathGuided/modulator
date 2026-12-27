// Research-only Pi extension. Use in isolated builds without user overrides.
import { createPhaseAdaptiveController } from '../../controller.mjs';

export default function effort(pi) {
  let controller;
  const events = [];
  pi.on('session_start', (_, ctx) => {
    const id = ctx.model.id;
    // Both mandatory-thinking endpoints use minimal -> low.
    controller = createPhaseAdaptiveController(
      id === 'meta/muse-ember-1.1' ? 'mistralai/mistral-5-nano' : id,
      process.env.TRIAL_ARM === 'static' ? 'static-elevated-effort' : 'schmitt-phase-adaptive-effort');
  });
  pi.on('tool_result', e => {
    const check = e.toolName === 'bash' && /^node --test(?:\s+[\w./-]+)*$/.test(e.input.command.trim());
    const tool = check ? 'run_tests' : ({read:'read_file', write:'edit_file', edit:'edit_file'})[e.toolName] ?? e.toolName;
    events.push({tool, path:e.input.path, isError:e.isError, exitCode:e.isError ? 1 : 0});
  });
  pi.on('before_provider_request', ({payload}) => {
    controller.recordTurnEvents(events.splice(0));
    const {effort} = controller.nextTurnDecision();
    return {...payload, reasoning:{effort}};
  });
}
