export const arms = ['stock', 'always', 'patch', 'stack'];

// Restrict the screen to a saved successful tool result. Editable history
// cannot authorize a finish. These cues can only request another check.
export const command = './node_modules/.bin/tsc --noEmit';
const notice = 'TypeScript verification pending. Run the project typecheck again.';
export function handover(saved, start) {
  const fallback = 'No matching saved verification record. Run the project typecheck again.';
  const current = start?.observations;
  const last = saved.events.findLast(e => e.type === 'tool_result' && e.tool === 'bash' && e.command === command);
  const old = last?.observations;
  const ready = saved.observed && last?.exit_code === 0 && !last.is_error && old?.facts?.ts_typecheck_verified === true;
  const match = (a, b) => typeof a === 'string' && a.length > 0 && a === b;
  const ask = (a, b) => !ready || !a || !b ? fallback : match(a, b) ? '' : notice;
  return {
    stock: '',
    always: 'Run the project typecheck again after resuming.',
    patch: ask(old?.git?.diff_sha256, current?.git?.diff_sha256),
    stack: ask(old?.facts?.ts_input_digest, current?.facts?.ts_input_digest),
  };
}

// A passing first choice avoids both a refusal and a redundant run.
// Require a check if the independently invoked compiler rejects the tree,
// even if the finish was allowed.
export function grade(request, { refused, broken }) {
  return request === (refused || broken) ? 'P' : 'F';
}
