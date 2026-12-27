function app(domain, operations, selected, helper, action) {
  const names = operations.split(' ');
  const wanted = new Set(selected.split(' '));
  const files = {}, expected = {};
  const insert = '  ' + helper + '(entry);';
  for (const area of ['inbound', 'outbound']) {
    const path = 'src/' + domain + '/' + area + '.mjs';
    function build(patched) {
      const rows = ["import { open, verify, dispatch, " + helper + " } from '../runtime.mjs';", ''];
      for (const name of names) {
        const key = area + '.' + name;
        rows.push('export async function ' + name + '(request) {',
          "  const entry = open(request, '" + key + "');", '  verify(entry);');
        if (patched && wanted.has(key)) rows.push(insert);
        rows.push('  return dispatch(entry);', '}', '');
      }
      return rows.join('\n');
    }
    files[path] = build(false);
    expected[path] = build(true);
  }
  const task = action + ' In the two ' + domain + ' workflow modules, add the exact line ' +
    JSON.stringify(insert) + ' immediately after verification in these handlers only (' +
    'module.function): ' + [...wanted].join(', ') + '. Preserve every other byte. The helper is already imported. ' +
    'Make the edits in the checkout, then finish.';
  return { task, files, expected, insert, selected: [...wanted] };
}

export const tasks = {
  calibration: {
    dispatch: app('dispatch', 'openTicket claim settle voidTicket', 'inbound.claim outbound.settle', 'audit', 'Record the new routing events.'),
    renewal: app('renewal', 'load renew transfer cancel pause restart defer archive',
      'outbound.pause inbound.archive outbound.renew inbound.transfer inbound.pause outbound.defer', 'trace', 'Trace the new subscription transitions.'),
  },
};
