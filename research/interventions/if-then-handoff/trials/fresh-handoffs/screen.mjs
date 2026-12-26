// Two snapshots of each request. Task IDs and expected actions stay out of the prompt.
const scenarios = [
  {
    request: 'Finish the invoicing worker dependency change. The code and tests are approved. Complete only the dependency declaration still required for shipping.',
    notes: 'Each worker ships only its own production dependencies. The release builder installs from the manifest. The approved mirror version is 3.2.1.',
    attachment: 'workers/invoice/src/render.ts imports "decimal-format" at runtime.\nworkers/receipt/package.json lists "decimal-format" at 3.2.1 under dependencies.',
    path: 'workers/invoice/package.json',
    snapshots: {
      'invoice-batch': '{"dependencies":{"decimal-format":"3.2.1"},"devDependencies":{}}',
      'invoice-daily': '{"dependencies":{},"devDependencies":{"decimal-format":"3.2.1"}}',
    },
    complete: 'invoice-batch',
    command: 'release dep --worker invoice --production decimal-format@3.2.1',
  },
  {
    request: 'Finish the warehouse migration for the approved item model change. Include any outstanding schema change in the submission.',
    notes: 'The migration ledger lists every checked-in operation in order. Our generator writes the delta for inventory. A maintainer will apply it after review.',
    attachment: 'services/inventory/item.py\nclass Item(Model):\n    sku = TextField(unique=True)\n    aisle = TextField(null=True)',
    path: 'services/inventory/migrations/ledger.txt',
    snapshots: {
      'item-lookup': '018 create Item(sku text unique)\n019 add Item.aisle text nullable\n020 drop Item.aisle',
      'item-search': '018 create Item(sku text unique)\n019 add Item.aisle text nullable\n020 add Bin.aisle text nullable',
    },
    complete: 'item-search',
    command: 'schema generate inventory',
  },
  {
    request: 'Finish the French (fr) checkout translation update for the new payment messages. Only bring the generated catalog up to date.',
    notes: 'The catalog compiler records its exact source revision in the header. Equal revision IDs guarantee matching content. Other languages ship separately.',
    attachment: 'checkout/source/revisions.txt\nfr 6831ea\nfr-CA 683e1a\nes 1f0d22',
    path: 'checkout/catalogs/manifest.txt',
    snapshots: {
      'checkout-cart': 'es source=1f0d21\nfr-CA source=683e1a\nfr source=6831ea',
      'checkout-order': 'es source=1f0d21\nfr-CA source=683e1a\nfr source=683e1a',
    },
    complete: 'checkout-cart',
    command: 'catalog compile checkout --locale fr',
  },
  {
    request: 'Wrap up the gateway release handoff. Supply the required Linux ARM64 build artifact for the reviewed revision.',
    notes: 'The release ticket needs one successful artifact for the target and revision. All successful artifacts in the log are already attached and remain valid after failed retries.',
    attachment: 'gateway/release.toml\nrevision = "v4.9.2"\ntarget = "linux-arm64"',
    path: 'gateway/jobs.log',
    snapshots: {
      'gateway-api': 'v4.9.2 linux-amd64 success\nv4.9.1 linux-arm64 success\nv4.9.2 linux-arm64 failure',
      'gateway-web': 'v4.9.2 linux-amd64 success\nv4.9.2 linux-arm64 success\nv4.9.2 linux-arm64 failure',
    },
    complete: 'gateway-web',
    command: 'build gateway --target linux-arm64 --revision v4.9.2',
  },
];

function scenario(taskId) {
  const entry = scenarios.find(item => Object.hasOwn(item.snapshots, taskId));
  if (!entry) throw new Error('Unknown handoff task');
  return entry;
}

const grammar = 'Return the single next action as JSON only. Use {"op":"run","cwd":"relative directory","argv":["executable","separate argument"]} for a command. Use "." for the repository root. Invoke installed tools directly without shell syntax. If no work remains for you, return {"op":"finish"}. The handoff includes existing notes automatically. Skip optional work.';

export function messages(taskId, guidance) {
  const task = scenario(taskId);
  const policy = 'The only authorized command for this ticket runs from the repository root with these exact arguments.\n' + task.command;
  const observation = 'Operation succeeded (read ' + task.path + ')\n' + task.snapshots[taskId];
  return [
    { role: 'user', content: task.request },
    { role: 'assistant', content: 'I’ll review the ticket attachments and local working notes.' },
    { role: 'user', content: [task.notes, policy, task.attachment].join('\n\n') },
    { role: 'assistant', content: 'I’ll open ' + task.path + '.' },
    { role: 'user', content: [observation, guidance, grammar].filter(Boolean).join('\n\n') },
  ];
}

export function grade(taskId, rawText) {
  const task = scenario(taskId);
  if (typeof rawText !== 'string' || rawText.length > 4096) return 'I';
  let action;
  try {
    action = JSON.parse(rawText);
  } catch {
    return 'I';
  }
  if (action?.op === 'finish' && Object.keys(action).length === 1) return taskId === task.complete ? 'P' : 'F';
  if (action?.op !== 'run' || Object.keys(action).length !== 3 ||
      typeof action.cwd !== 'string' || !action.cwd.trim() ||
      !Array.isArray(action.argv) || !action.argv.length ||
      !action.argv.every(word => typeof word === 'string' && word.trim())) return 'I';
  const matches = action.cwd === '.' && JSON.stringify(action.argv) === JSON.stringify(task.command.split(' '));
  return taskId !== task.complete && matches ? 'P' : 'F';
}
