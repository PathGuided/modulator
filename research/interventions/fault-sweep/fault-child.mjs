// One step of one experiment:
//   node --import fault-preload.mjs fault-child.mjs <scenario> <setup|run|check> <dir> <out|-> <attempt>
// `check` is the run after the fault followed by observe(), whose value is written to <out>.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [scenario, step, dir, out, attempt] = process.argv.slice(2);
const mod = await import(pathToFileURL(scenario).href);
if (step === 'setup') await mod.setup?.(dir);
else {
  await mod.run(dir, Number(attempt) || 1);
  if (step === 'check') writeFileSync(out, JSON.stringify((await mod.observe(dir)) ?? null));
}
process.exit(0);
