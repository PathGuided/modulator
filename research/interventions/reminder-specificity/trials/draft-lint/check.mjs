import assert from 'node:assert/strict';
import { createDefaultRegistry } from '../../../../../src/detectors/index.mjs';
import { buildDeterministicRuleDraft } from '../../../../../src/distill/rule-drafter.mjs';
import { DETECTOR_EXPECTATION_HINTS } from '../../../../../src/distill/failure-miner.mjs';

const registry = createDefaultRegistry();
const read = {type:'tool_result',tool:'read',path:'src/store.js',is_error:false,turn_call_count:1};
const edit = {...read,tool:'edit'};
const shell = {...read,tool:'bash',command:'node cli.js'};
const git = {dirty:true,diff_lines:86,diff_sha256:'a'};
export const incidents = {
  lookup:[ 'single_lookup_streak', read, {...read,turn_call_count:2}, false ],
  unread:[ 'tests_passed_diff_unread', shell, {...shell,command:'git diff',observations:{git:{...git,diff_read_sha256:'a'}}}, false ],
  probe:[ 'nothing_executed', read, shell, false ],
  batch:[ 'single_call_streak', read, {...read,turn_call_count:3}, true ],
  native:[ 'shell_rewrote_source', shell, edit, true ],
  mismatch:[ 'edit_did_not_match', edit, edit, true ],
  path:[ 'path_not_found', read, {...read,observations:{facts:{path_recovered:true}}}, true ],
  hygiene:[ 'diff_unclean', shell, {...shell,observations:{git:{problems:[]}}}, true ],
};

export function candidate([detector,event]) {
  const cluster = {kind:'detector_failure',role:detector==='nothing_executed'?'review':'build',
    detector,tools:[event.tool],session_count:2,occurrence_count:2,
    recommended_expect_detector:DETECTOR_EXPECTATION_HINTS[detector].expect_detector};
  return {cluster,rule:buildDeterministicRuleDraft(cluster).rule};
}

export function valid([detector,origin,response,available],rule) {
  if (!rule) return !available;
  const accepts = event => registry.getDetector(rule.expect.detector).run(event,{origin}).matched === true;
  return accepts(response) && !accepts({...read,path:"docs/guide.md"}) && rule.when.detector===detector;
}

const calibration = [
  ['single_lookup_streak', {...read,tool:'grep'}, {...read,tool:'grep',turn_call_count:2},false],
  ['shell_rewrote_source', shell, {...read,tool:'write'},true],
];
const reference = calibration.map(row=>row[3]?candidate(row).rule:null);
const check = rules => rules.every((r,i)=>valid(calibration[i],r));
assert(check(reference));
assert(!check([null,null]));
assert(!check([candidate(calibration[0]).rule,reference[1]]));
assert(!check([null,{...reference[1],expect:{detector:'batched_turn'}}]));
assert.deepEqual(calibration.map(row=>valid(row,candidate(row).rule)),[false,true]);
