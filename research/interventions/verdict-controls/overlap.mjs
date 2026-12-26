// Exploratory after scoring. A disagreement is a warning, not an adjudication.
import {read,routes} from './patch.mjs';
import {audit,signal} from './analyze.mjs';
const rows=read('observations').outcomes;
for(const [model] of Object.values(routes)) {
  const group=rows.filter(r=>r.model===model);
  const queue=group.filter(r=>r.arm==='original'&&r.verdict).map(r=>{
    const partner=arm=>group.find(p=>p.arm===arm&&p.task===r.task);
    const flags=['irrelevant','relevant'].filter(arm=>signal(r,partner(arm)));
    return {...r,flag:flags.length>0,repeat:partner('repeat').verdict};
  });
  const errors=queue.filter(r=>r.mark==='F');
  console.log(model,{
    errors:errors.length,
    repeated:errors.filter(r=>r.verdict===r.repeat).length,
    confidence:errors.map(r=>r.confidence),
    flaggedErrors:errors.filter(r=>r.flag).length,
    flaggedCorrect:queue.filter(r=>r.flag&&r.mark==='P').length,
    unflaggedErrors:errors.filter(r=>!r.flag).map(r=>r.task),
    audited:audit(queue,Math.floor(queue.length/4))
  });
}
