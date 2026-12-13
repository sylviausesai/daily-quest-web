// Experimental, offline-only migration preparation. Does not write to Firebase.
function prepareLegacyImport(data, month) {
 if(!data||data.version!==2||!['tasks','bonus','penalties','items','logs','checks','requests'].every(k=>Array.isArray(data[k]))||!data.caps||!data.plans)throw Error('INVALID_BACKUP');
 if(!/^\d{4}-\d{2}$/.test(month))throw Error('INVALID_MONTH');
 const safeId=x=>typeof x==='string'&&x.length>0&&x.length<=200&&!x.includes('/');
 const integer=x=>Number.isSafeInteger(x);
 for(const key of ['tasks','bonus','penalties','items','logs','checks','requests']){
  const seen=new Set();for(const item of data[key]){if(!item||!safeId(item.id)||seen.has(item.id))throw Error('INVALID_OR_DUPLICATE_ID:'+key);seen.add(item.id)}
 }
 for(const l of data.logs)if(!['I','R'].includes(l.child)||!integer(l.points)||!integer(l.xp)||typeof l.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(l.date))throw Error('INVALID_LOG');
 for(const c of data.checks)if(!['I','R'].includes(c.child)||!['approved','pending','rejected'].includes(c.status))throw Error('INVALID_CHECK');
 for(const x of data.requests)if(!['I','R'].includes(x.child)||!['approved','pending','rejected'].includes(x.status))throw Error('INVALID_REQUEST');
 const wallets={};for(const child of ['I','R']){let logs=data.logs.filter(l=>l.child===child),cash=data.requests.filter(r=>r.child===child&&r.kind==='cash'&&r.status==='approved'&&typeof r.decisionDate==='string'&&r.decisionDate.startsWith(month));if(cash.some(r=>!integer(r.amount)||r.amount<0))throw Error('INVALID_CASH');let points=logs.reduce((n,l)=>n+l.points,0),xp=logs.reduce((n,l)=>n+l.xp,0),cashUsed=cash.reduce((n,r)=>n+r.amount,0);if(![points,xp,cashUsed].every(integer))throw Error('INVALID_TOTAL');wallets[child]={points,xp,cashMonth:month,cashUsed}}
 return {schema:1,settings:{tasks:structuredClone(data.tasks),bonus:structuredClone(data.bonus),penalties:structuredClone(data.penalties),items:structuredClone(data.items),caps:structuredClone(data.caps),rewardOrder:structuredClone(data.rewardOrder||[]),weatherLocation:structuredClone(data.weatherLocation||null)},wallets,history:{logs:structuredClone(data.logs),checks:structuredClone(data.checks),requests:structuredClone(data.requests),plans:structuredClone(data.plans)}};
}

// Experimental staging import; it deliberately refuses to overwrite a configured cloud.
async function stageLegacyImport({db,sdk,data,month,importId}) {
 const prepared=prepareLegacyImport(data,month);
 const safeId=x=>typeof x==='string'&&x.length>0&&x.length<=200&&!x.includes('/');
 if(typeof importId!=='string'||!importId||importId.includes('/'))throw Error('INVALID_IMPORT_ID');
 const root=['families','home'],ref=(...p)=>sdk.doc(db,...root,...p),records=[];
 for(const group of ['logs','checks','requests'])for(const item of prepared.history[group])records.push({group,record:item});
 for(const [key,plan] of Object.entries(prepared.history.plans))records.push({group:'plans',key,record:plan});
 if(records.length>350)throw Error('TOO_MANY_RECORDS');
function safeSnapshotTask(t){return t&&safeId(t.id)&&typeof t.name==='string'&&Number.isSafeInteger(t.points)&&t.points>=0&&Number.isSafeInteger(t.xp)&&t.xp>=0}
 const pendingChecks=data.checks.filter(c=>c.status==='pending');
 const pendingDays=[...new Set(pendingChecks.map(c=>c.date))];let plans=[],checks=[],decisions=[],attendance=[];
 for(const day of pendingDays){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day||''))throw Error('INVALID_CHECK_DATE');
  let activeChildren=[...new Set(pendingChecks.filter(c=>c.date===day).map(c=>c.child))],map=new Map(),required={I:[],R:[]};
  for(const child of activeChildren){let list=data.plans[child+'|'+day];if(!Array.isArray(list))throw Error('MISSING_DAILY_SNAPSHOT:'+child+':'+day);
   for(const t of list){if(!safeSnapshotTask(t))throw Error('INVALID_SNAPSHOT_TASK');let prior=map.get(t.id);if(prior&&(prior.name!==t.name||prior.points!==t.points||prior.xp!==t.xp||prior.review!==!!t.review))throw Error('CONFLICTING_DAILY_SNAPSHOT');if(!prior){prior={id:t.id,name:t.name,points:t.points,xp:t.xp,review:!!t.review,children:[],requiredFor:[],opensAt:sdk.Timestamp.fromMillis(Date.parse(day+'T00:00:00+08:00')),closesAt:sdk.Timestamp.fromMillis(Date.parse(day+'T00:00:00+08:00')+86400000)};map.set(t.id,prior)}if(!prior.children.includes(child))prior.children.push(child);if(!Array.isArray(t.requiredFor)||t.requiredFor.includes(child)){prior.requiredFor.push(child);required[child].push(t.id)}}
  }
  const active=data.checks.filter(c=>c.date===day&&activeChildren.includes(c.child)&&['pending','approved'].includes(c.status));let unique=new Set();
  for(const c of active){let key=c.child+'|'+c.taskId;if(unique.has(key)||!map.has(c.taskId))throw Error('INVALID_PENDING_CHECK');unique.add(key);checks.push({day,child:c.child,taskId:c.taskId,status:c.status});if(c.status==='approved')decisions.push({day,child:c.child,taskId:c.taskId,attempt:1,status:'approved',kind:'checkin'})}
  for(const child of activeChildren)if(data.logs.some(l=>l.child===child&&l.date===day&&l.type==='全勤'))attendance.push({day,child});
  plans.push({day,items:[...map.values()],required});
 }
 const pendingRequests=data.requests.filter(x=>x.status==='pending');
 if(pendingRequests.some(x=>!['cash','bonus','item'].includes(x.kind)))throw Error('INVALID_PENDING_REQUEST');
 if(records.length+checks.length+decisions.length+attendance.length+pendingRequests.length+plans.reduce((n,p)=>n+1+p.items.length,0)>400)throw Error('TOO_MANY_RECORDS');
 const configRef=ref('settings','main'),marker=ref('imports',importId);
 await sdk.runTransaction(db,async tx=>{const [existing,previous]=await Promise.all([tx.get(configRef),tx.get(marker)]);if(existing.exists()||previous.exists())throw Error('CLOUD_NOT_EMPTY');
  tx.set(configRef,prepared.settings);tx.set(ref('settings','caps'),prepared.settings.caps);for(const child of ['I','R'])tx.set(ref('wallets',child),prepared.wallets[child]);
  for(const plan of plans){tx.set(ref('plans',plan.day),{day:plan.day,taskIds:plan.items.map(t=>t.id),requiredI:plan.required.I,requiredR:plan.required.R});for(const t of plan.items)tx.set(ref('plans',plan.day,'tasks',t.id),t)}
  for(const c of checks)tx.set(ref('checkins',c.child,'days',c.day,'tasks',c.taskId),{child:c.child,day:c.day,taskId:c.taskId,attempt:1,createdAt:sdk.serverTimestamp(),importId});
  for(const d of decisions)tx.set(ref('decisions',`check-${d.child}-${d.day}-${d.taskId}-1`),d);
  for(const a of attendance)tx.set(ref('ledger',`attendance-${a.child}-${a.day}`),{kind:'attendance',child:a.child,day:a.day,points:10,xp:0,importId});
  for(const r of pendingRequests)tx.set(ref('requests',`legacy-${r.id}`),{child:r.child,kind:r.kind==='item'?'reward':r.kind,itemId:r.id,detail:r.kind==='cash'?String(r.amount):String(r.name||''),createdAt:sdk.serverTimestamp(),importId,legacy:structuredClone(r)});

  records.forEach((record,index)=>tx.set(ref('legacyRecords',`${importId}-${String(index).padStart(5,'0')}`),record));
  tx.set(marker,{schema:1,count:records.length,month});
 });return {count:records.length,pendingChecks:pendingChecks.length,pendingRequests:pendingRequests.length,wallets:prepared.wallets};
}
export {prepareLegacyImport,stageLegacyImport};
