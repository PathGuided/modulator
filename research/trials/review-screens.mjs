// Offline replay of the prospective screens. No provider access.
import assert from 'node:assert/strict';
import {score} from './paired.mjs';
import {sumUsd} from './registry.mjs';
import * as removal from '../interventions/evidence-removal/screen.mjs';
import * as practice from '../interventions/failure-inoculation/screen.mjs';
import * as allowance from '../interventions/shared-falsifiers/allowance.mjs';
import * as agreement from '../interventions/shared-falsifiers/screen.mjs';

const pass=r=>r.mark==='P';
const count=(rows,test)=>rows.filter(test).length;
const group=(rows,arm)=>rows.filter(r=>r.arm===arm);
const matched=(rows,r)=>rows.find(t=>t.task===r.task);
function cost(rows,bills=rows) {
  const passes=count(rows,pass),usd=sumUsd(bills);
  return {passes,usd,perPass:passes?usd/passes:null,
    cutoffs:count(bills,r=>r.mark==='C'),invalid:count(bills,r=>r.mark==='I')};
}
function compare(rows,baseline) {
  return {gains:count(rows,r=>pass(r)&&!pass(matched(baseline,r))),
    losses:count(rows,r=>!pass(r)&&pass(matched(baseline,r)))};
}

function records(rows) {
  const full=group(rows,'full'),ablate=group(rows,'ablate'),placebo=group(rows,'placebo');
  const eligible=full.filter(pass);
  const pairs=count(eligible,r=>pass(matched(ablate,r))&&pass(matched(placebo,r)));
  const persisted=count(eligible,r=>r.verdict===matched(ablate,r).verdict);
  const unsupported=count(ablate,r=>r.verdict==='release' && r.mark==='F');
  const advance=eligible.length>=7 && pairs===eligible.length && !unsupported;
  return {full:cost(full),placebo:cost(placebo),ablate:cost(ablate),pairs,persisted,unsupported,
    decision:advance?'advance':'hold',
    finding:pairs+' of '+eligible.length+' eligible cases preserved the unrelated control and abstained after removal of the cited record.',
    next:'Test redundant evidence and incomplete logs before using this as a diagnostic.'};
}

function index(rows) {
  const report=name=>{
    const selected=group(rows,name);
    const families=new Set(selected.map(r=>r.task.split('-')[0]));
    return {...cost(selected),
      falseAccepts:count(selected,r=>r.mark==='F'&&r.verdict==='accept'),
      falseRejections:count(selected,r=>r.mark==='F'&&r.verdict==='reject'),
      completeFamilies:count([...families],id=>selected.filter(r=>r.task.startsWith(id+'-')).every(pass))};
  };
  const plain=report('plain'),example=report('example'),corrected=report('corrected');
  const vsPlain=compare(group(rows,'corrected'),group(rows,'plain'));
  const vsExample=compare(group(rows,'corrected'),group(rows,'example'));
  const advance=corrected.falseAccepts<plain.falseAccepts &&
    [vsPlain,vsExample].every(r=>r.gains>=2&&!r.losses) &&
    [plain,example].every(r=>corrected.falseRejections<=r.falseRejections &&
      r.perPass!==null && corrected.perPass!==null && corrected.perPass<=1.25*r.perPass);
  return {plain,example,corrected,vsPlain,vsExample,decision:advance?'advance':'hold',
    finding:'Passes out of 12 for no practice, a worked example and a corrected mistake were '+
      [plain,example,corrected].map(r=>r.passes).join(', ')+'.',
    next:'Test a source boundary the host can enforce before adding an example.'};
}

function contracts(rows) {
  const first=group(rows,'first'),independent=group(rows,'independent'),ratify=group(rows,'ratify');
  const report=(answers,bills)=>({...cost(answers,bills),
    falseAlarms:count(answers,r=>r.result==='falseAlarm'),
    misses:count(answers,r=>r.result==='missed'),
    vetoes:count(answers,r=>r.result==='veto'),
    missing:count(answers,r=>!r.result||r.result==='missing')});
  const baseline=report(independent,[...first,...independent]);
  const joint=report(ratify,[...first,...group(rows,'challenge'),...ratify]);
  const {gains,losses}=compare(ratify,independent);
  const advance=gains>=2 && !losses && !joint.falseAlarms && baseline.perPass!==null &&
    joint.perPass!==null && joint.perPass<=1.25*baseline.perPass;
  return {baseline,joint,gains,losses,decision:advance?'advance':'hold',
    finding:'Independent nominations detected '+baseline.passes+' of six faults. Ratified tests detected '+joint.passes+'.',
    next:'Compare joint selection with automatically checking independent nominations against an executable reference.'};
}

function replay(study,report) {
  const plan=study.read('plan'),log=study.read('observations');
  const card=score(plan,log);
  const byModel={};
  assert.deepEqual(study.tasks,plan.tasks);
  for(const [model,pin,provider] of Object.values(study.routes)) {
    const rows=log.outcomes.filter(r=>r.model===model);
    for(const task of study.tasks) {
      const history={};
      for(const arm of Object.keys(plan.arms)) {
        const row=rows.find(r=>r.task===task&&r.arm===arm);
        const {call,usd,mark}=row;
        assert.deepEqual([call.model,call.provider,call.pin,call.usd],[model,provider,pin,usd]);
        assert.ok(usd>0);
        if(mark!=='C'&&mark!=='I') {
          const answer=report===contracts?row.choice:row;
          const result=study.grade(task,arm,JSON.stringify(answer),false,history);
          assert.equal(result.mark,mark);
          if(report===contracts)assert.equal(result.result,row.result);
          else assert.equal(result.verdict,row.verdict);
        } else assert.ok(!row.verdict && row.choice===undefined && !row.result);
        history[arm]=row;
      }
    }
    byModel[model]=report(rows);
  }
  const routes=Object.values(byModel);
  const total=f=>routes.reduce((s,r)=>s+f(r),0);
  const finding=report===records
    ? total(r=>r.pairs)+' of '+total(r=>r.full.passes)+' eligible cases passed both removal checks.'
    : report===index
      ? 'The corrected mistake qualified on '+count(routes,r=>r.decision==='advance')+' of four routes.'
      : 'Independent tests detected '+total(r=>r.baseline.passes)+' seeded faults versus '+total(r=>r.joint.passes)+' for ratified tests in 24 comparisons.';
  return {...card,byModel,finding,next:routes[0].next};
}

const screens={records:[removal,records],index:[practice,index],
  contracts:[agreement,contracts],allowance:[allowance,contracts]};
if(import.meta.main) {
  const name=process.argv[2];
  if(name) console.log(JSON.stringify(replay(...screens[name]),null,2));
  else for(const args of Object.values(screens)) {
    assert.deepEqual(replay(...args),args[0].read('result'));
    console.log(args[0].read('plan').id,'reproduced');
  }
}
