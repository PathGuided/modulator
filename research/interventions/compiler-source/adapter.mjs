import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync,mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPiAdapter,createPiHookController } from '../../../src/adapters/pi/index.mjs';
import { createEngine } from '../../../src/core/index.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { loadBundledPacks } from '../../../src/packs/index.mjs';
import { compactOutput } from '../../../src/transforms/compact-output.mjs';

export async function deliver(text,isError,command='make -k') {
  const outer = mkdtempSync(join(tmpdir(),'source-replay-'));
  try {
    const cwd = join(outer,'repo');
    mkdirSync(cwd);
    execFileSync('git',['init','-q'],{cwd});
    const registry = createDefaultRegistry();
    const adapter = createPiAdapter({ cwd,scratchDir:join(outer,'scratch'),registry,mode:'active' });
    const packs = loadBundledPacks({registry,includeUniversal:true,stacks:[]}).packs.map(e => e.pack);
    const engine = createEngine({registry,packs,disabledRules:['fresh-self-review'],capabilities:adapter.getCapabilities(),mode:'active'});
    const controller = createPiHookController({cwd,adapter,engine,role:'build',mode:'active'});
    await controller.onSessionStart({session_id:'source-replay',role:'build'});
    await controller.onBeforeAgentStart({});
    await controller.onTurnStart();
    const event = {toolName:'bash',toolCallId:'report',input:{command}};
    assert.ok(!(await controller.onToolCall(event))?.block);
    const status = isError ? 1 : 0;
    const result = await controller.onToolResult({
      ...event,isError,exitCode:status,cancelled:false,timedOut:false,
      content:[{type:'text',text}],details:{exitCode:status},
    });
    const path = result?.details?.storedArtifactPath;
    const visible = result?.content?.[0]?.text ?? text;
    if (path) {
      assert.ok(visible.includes(path));
      assert.equal(readFileSync(path,'utf8'),text);
      return { route:'stored',visible };
    }
    const expected = compactOutput({text,is_error:isError,exit_code:status},{max_lines:120,max_bytes:8192});
    assert.ok(visible === expected.text,'Unexpected Pi delivery');
    return { route:expected.changed ? 'compact' : 'raw',visible };
  } finally { rmSync(outer,{recursive:true,force:true}); }
}
