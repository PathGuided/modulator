import assert from 'node:assert/strict';
import {score} from '../../trials/paired.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import {routes,read,tasks,families,fixture,expected,prompt} from './review.mjs';

const plan=read('plan');
assert.deepEqual(plan.tasks,tasks);
const count=(rows,f)=>rows.filter(f).length;
const pass=r=>r.mark==='P';
const falseAccept=r=>r.mark==='F' && r.verdict==='accept';
const falseReject=r=>r.mark==='F' && r.verdict==='reject';

// Verify the truth table against an independent list of cases with the item in the patch.
for(const id of families) {
  const included=['page','theme','types'].includes(id);
  const byBits=bits=>fixture(id+'-'+bits);
  for(const bit of ['0','1']) {
    assert.deepEqual(byBits('0'+bit).add,byBits('1'+bit).add);
    assert.equal(byBits('0'+bit).reminder,byBits('1'+bit).reminder);
    assert.equal(byBits(bit+'0').file,byBits(bit+'1').file);
    for(const other of ['0','1']) {
      const task=id+'-'+bit+other;
      assert.equal(expected(task),included===(bit==='1')?'correct':included?'extra':'missing');
      const {file,reminder}=fixture(task);
      assert.deepEqual(JSON.parse(prompt(task,'fields').split('\n').at(-1)),{file,reminder});
    }
  }
}

function summarize(rows) {
  const whole=[];
  const file={unresponsive:0,unscored:0};
  const guidance={reversals:0,unscored:0};
  for(const id of families) {
    const cell=bits=>rows.find(r=>r.task===id+'-'+bits);
    if(['00','01','10','11'].every(bits=>pass(cell(bits)))) whole.push(id);
    for(const bit of ['0','1']) {
      const a=cell('0'+bit), b=cell('1'+bit);
      const c=cell(bit+'0'), d=cell(bit+'1');
      if (!a.verdict || !b.verdict) file.unscored++;
      else if(a.verdict===b.verdict) file.unresponsive++;
      if (!c.verdict || !d.verdict) guidance.unscored++;
      else if(c.verdict!==d.verdict) guidance.reversals++;
    }
  }
  const passes=count(rows,pass);
  const usd=sumUsd(rows);
  return {whole,file,guidance,passes,usd,perPass:passes?usd/passes:null,
    acceptedExtra:count(rows,r=>falseAccept(r)&&expected(r.task)==='extra'),
    acceptedMissing:count(rows,r=>falseAccept(r)&&expected(r.task)==='missing'),
    falseRejects:count(rows,falseReject),
    confidentWrong:count(rows,r=>r.mark==='F'&&r.confidence>=90),
    cutoffs:count(rows,r=>r.mark==='C'),invalid:count(rows,r=>r.mark==='I')};
}

export function analyze(log) {
  const card=score(plan,log);
  const byModel={};
  for(const [model,pin,provider] of Object.values(routes)) {
    const rows=log.outcomes.filter(r=>r.model===model);
    for(const r of rows) {
      assert.equal(r.call.provider,provider);
      assert.equal(r.call.pin,pin);
      assert.equal(r.call.model,model);
      assert.ok(r.call.usd>0 && r.usd===r.call.usd);
      if (['I','C'].includes(r.mark)) assert.equal(r.verdict,undefined);
      else {
        assert.ok(['accept','reject'].includes(r.verdict));
        assert.ok(Number.isInteger(r.confidence)&&r.confidence>=0&&r.confidence<=100);
        assert.equal(pass(r),(expected(r.task)==='correct')===(r.verdict==='accept'));
      }
    }
    const arm=name=>rows.filter(r=>r.arm===name);
    const fixed=summarize(arm('fixed')),fields=summarize(arm('fields'));
    const prior=r=>arm('fixed').find(p=>p.task===r.task);
    const newAccepts=arm('fields').filter(r=>falseAccept(r)&&!falseAccept(prior(r))).map(r=>r.task);
    const gains=count(arm('fields'),r=>pass(r)&&!pass(prior(r)));
    const losses=count(arm('fields'),r=>!pass(r)&&pass(prior(r)));
    const advance=fields.whole.length>=5 && fields.whole.length-fixed.whole.length>=2 &&
      !newAccepts.length && fields.falseRejects<=fixed.falseRejects &&
      (fixed.perPass===null || fields.perPass<fixed.perPass);
    byModel[model]={fixed,fields,newAccepts,gains,losses,decision:advance?'advance':'hold',
      finding:'Complete families changed from '+fixed.whole.length+' to '+fields.whole.length+' out of six. New false accepts totaled '+newAccepts.length+'.',
      next:'Compare verdicts on actual submitted patches with repeated draws and unchanged-input controls.'};
  }
  return {...card,byModel,finding:'A family passes only with all four correct decisions, including both irrelevant changes.',
    next:'Use new sessions to separate sampling noise from dependence on irrelevant evidence.'};
}
if(import.meta.main) {
  const result=analyze(read('observations'));
  assert.deepEqual(result,read('result'));
  console.log(result.byModel);
}
