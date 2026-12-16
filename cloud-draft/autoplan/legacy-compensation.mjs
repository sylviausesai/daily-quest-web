// Identify source ledger rows without guessing when a legacy record is ambiguous.
function findLegacyCompensation({child,day,taskId,legacy}) {
 const rows=(legacy||[]).filter(x=>x&&x.record&&typeof x.record==='object');
 const checks=rows.filter(x=>x.group==='checks').map(x=>x.record).filter(x=>x.child===child&&x.date===day&&x.taskId===taskId&&x.status==='approved');
 if(checks.length!==1)return {status:'review',reason:'ambiguous-check'};
 const check=checks[0];
 const logs=rows.filter(x=>x.group==='logs').map(x=>x.record).filter(x=>x.child===child&&x.date===day&&x.type==='任務'&&x.description===check.name);
 if(logs.length!==1)return {status:'review',reason:'ambiguous-log'};
 const log=logs[0];
 if(!Number.isSafeInteger(log.points)||log.points<0||!Number.isSafeInteger(log.xp)||log.xp<0||log.points!==check.points||log.xp!==check.xp)return {status:'review',reason:'amount-mismatch'};
 // A name may have been reused for another approved task on the same day.
 if(rows.filter(x=>x.group==='checks').map(x=>x.record).filter(x=>x.child===child&&x.date===day&&x.name===check.name&&x.status==='approved').length!==1)return {status:'review',reason:'duplicate-name'};
 return {status:'verified',points:log.points,xp:log.xp};
}
export {findLegacyCompensation};
