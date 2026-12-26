import { collect as run } from './edit.mjs';
export const alternate={
  bridge:['exports','./adapters/pi','./adapters/bridge','Use bridge in place of pi.','./src/adapters/bridge/index.mjs'],
  addon:['exports','./adapters/opencode/plugin','./adapters/wing/plugin','Use wing in place of opencode.','./src/adapters/wing/plugin.mjs'],
  stack:['exports','./packs/stack/typescript-node','./packs/stack/scala','Use scala in place of typescript-node.','./packs/stack/scala/pack.json'],
  contract:['exports','./contracts','./events','Replace contracts with events.','./src/events/index.mjs'],
  parse:['exports','./spec-parser','./rule-parser','Use rule in place of spec.','./src/rule-parser.mjs'],
  trace:['bin','modulator-harness','modulator-trace','Use trace in place of harness.','./src/cli/trace.mjs'],
  runner:['bin','modulator','modulator-run','This alias should point at the same file.','./src/cli/modulator.mjs'],
  publish:['scripts','ab','publish-report','Use publish-report in place of ab.','node scripts/publish-report.mjs'],
  check:['scripts','demo','check-demo','Replace run-demo with check-demo and append --verify.','node demo/check-demo.mjs --verify'],
  verify:['scripts','rehearse','verify-setups','Replace rehearse-setups with verify-setups and append --ci.','node scripts/verify-setups.mjs --ci'],
};
export const collect=(job,dir,reply)=>run(job,dir,reply,alternate);
