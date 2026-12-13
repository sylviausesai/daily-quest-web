// Experimental deterministic projection. Inputs must come from rules-protected Firestore.
const CHILDREN=['I','R'];
function validDay(day){if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;const d=new Date(day+'T12:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===day}
function scheduled(task,child,day){if(!validDay(day)||!task||!task.active||!Array.isArray(task.children)||!task.children.includes(child)||!Array.isArray(task.days))return false;let d=new Date(day+'T12:00:00Z'),m=d.getUTCMonth()+1;return task.days.includes(d.getUTCDay())&&(task.season==='daily'||task.season==='winter'&&[1,2].includes(m)||task.season==='summer'&&[7,8].includes(m))}
function projectFamily({plans,checkins,decisions,ledger,overrides={}}){
 const result={I:{points:0,xp:0,entries:[]},R:{points:0,xp:0,entries:[]}},plansByDay=new Map(),checks=new Map(),decisionMap=new Map(),paidAttendance=new Set();
 const add=(child,entry)=>{if(!result[child]||!Number.isSafeInteger(entry.points)||!Number.isSafeInteger(entry.xp))throw Error('INVALID_LEDGER');result[child].points+=entry.points;result[child].xp+=entry.xp;if(!Number.isSafeInteger(result[child].points)||!Number.isSafeInteger(result[child].xp))throw Error('OVERFLOW');result[child].entries.push(entry)};
 for(let p of plans){if(!validDay(p.day)||!p.tasks||typeof p.tasks!=='object'||plansByDay.has(p.day))throw Error('INVALID_PLAN');plansByDay.set(p.day,p)}
 for(let c of checkins){if(!CHILDREN.includes(c.child)||!validDay(c.day)||typeof c.taskId!=='string'||!Number.isSafeInteger(c.attempt)||c.attempt<1)throw Error('INVALID_CHECKIN');let key=`${c.child}|${c.day}|${c.taskId}`;if(checks.has(key))throw Error('DUPLICATE_CHECKIN');checks.set(key,c)}
 for(let d of decisions){if(d.kind!=='checkin')continue;let key=`${d.child}|${d.day}|${d.taskId}|${d.attempt}`;if(decisionMap.has(key))throw Error('DUPLICATE_DECISION');decisionMap.set(key,d)}
 for(let l of ledger){if(!CHILDREN.includes(l.child))throw Error('INVALID_LEDGER');if(l.kind==='legacy-attendance'){paidAttendance.add(`${l.child}|${l.day}`);continue}if(l.kind==='attendance-frozen')paidAttendance.add(`${l.child}|${l.day}`);if(['task','attendance'].includes(l.kind))continue;add(l.child,{kind:l.kind||'adjustment',day:l.day||'',description:String(l.name||''),points:l.points,xp:l.xp||0})}
 for(let [day,plan] of plansByDay){for(let child of CHILDREN){let scheduledTasks=Object.entries(plan.tasks).filter(([,t])=>scheduled(t,child,day));let override=overrides[`${child}|${day}`];let required=Array.isArray(override)?new Set(override):new Set(scheduledTasks.filter(([,t])=>!Array.isArray(t.requiredFor)||t.requiredFor.includes(child)).map(([id])=>id));let approved=new Set();
  for(let [id,t] of scheduledTasks){let c=checks.get(`${child}|${day}|${id}`);if(!c)continue;let d=decisionMap.get(`${child}|${day}|${id}|${c.attempt}`);let status=d?.status??(t.review?'pending':'approved');if(status!=='approved')continue;approved.add(id);if(!d?.countedInOpening){if(!Number.isSafeInteger(t.points)||t.points<0||!Number.isSafeInteger(t.xp)||t.xp<0)throw Error('INVALID_TASK');add(child,{kind:'task',day,taskId:id,description:String(t.name||''),points:t.points,xp:t.xp})}}
  const validRequired=[...required].filter(id=>scheduledTasks.some(([taskId])=>taskId===id));if(validRequired.length>0&&validRequired.every(id=>approved.has(id))&&!paidAttendance.has(`${child}|${day}`))add(child,{kind:'attendance',day,description:'每日全勤獎勵',points:10,xp:0});
 }}
 return result;
}
export {scheduled,projectFamily};
