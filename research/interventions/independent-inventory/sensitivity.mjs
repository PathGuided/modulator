import { sumUsd } from '../../trials/registry.mjs';
import * as manifest from './screen.mjs';
import * as choices from './choices.mjs';
import * as prerequisites from './prerequisites.mjs';

// Exploratory. Drop both requests sharing a set of proposals together.
for (const {read} of [manifest,choices,prerequisites]) {
  const {id,models,tasks}=read('plan');
  const {outcomes}=read('observations');
  for (const model of models) {
    const rows=outcomes.filter(r=>r.model===model);
    function cost(arm, excluded=[]) {
      const selected=rows.filter(r=>r.arm===arm&&!excluded.includes(r.task));
      const passes=selected.filter(r=>r.mark==='P').length;
      return passes ? sumUsd(selected)/passes : null;
    }
    const reductions=[];
    const size=id==='prerequisites'?1:2;
    for (let i=0;i<tasks.length;i+=size) {
      const pair=tasks.slice(i,i+size);
      const base=cost('direct',pair);
      const blind=cost('blind',pair);
      if (base===null || blind===null) throw new Error('Undefined cost per pass');
      reductions.push(100*(1-blind/base));
    }
    const cheaper=tasks.filter(task=>{
      const price=arm=>rows.find(r=>r.task===task&&r.arm===arm).usd;
      return price('blind')<price('direct');
    }).length;
    console.log(id,model,{cheaper,min:Math.min(...reductions),max:Math.max(...reductions)});
  }
}
