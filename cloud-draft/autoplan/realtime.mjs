// Experimental Firestore subscription. Never connect to production before review.
import {projectFamily,scheduled} from './projection.mjs?v=20261216c';const base=['families','home'];
function watchFamily({db,sdk,onUpdate,onError}){
 let state={plans:null,checks:null,decisions:null,ledger:null,requirements:null,requests:null,legacy:null,cashCaps:null},metadata={},stops=[],closed=false;
 const emit=()=>{if(closed||Object.values(state).some(x=>x===null))return;try{let overrides={};for(const x of state.requirements)for(const child of ['I','R'])if(Array.isArray(x[child]))overrides[`${child}|${x.id}`]=x[child];let plans=state.plans.map(x=>({day:x.id,tasks:x.tasks}));let projection=projectFamily({plans,checkins:state.checks,decisions:state.decisions,ledger:state.ledger,overrides});onUpdate({projection,plans,checks:state.checks,decisions:state.decisions,ledger:state.ledger,requirements:state.requirements,requests:state.requests,legacy:state.legacy,cashCaps:state.cashCaps,syncing:Object.values(metadata).some(x=>x.pending),fromCache:Object.values(metadata).some(x=>x.fromCache)})}catch(error){if(onError)onError(error)}};
 for(const [key,path] of [['plans','days'],['checks','checkins'],['decisions','decisions'],['ledger','ledger'],['requirements','requirements'],['requests','requests'],['legacy','legacyRecords'],['cashCaps','cashCaps']])stops.push(sdk.onSnapshot(sdk.collection(db,...base,path),{includeMetadataChanges:true},snap=>{metadata[key]={pending:snap.metadata.hasPendingWrites,fromCache:snap.metadata.fromCache};state[key]=snap.docs.filter(d=>!d.metadata.hasPendingWrites).map(d=>({...d.data(),id:d.id}));emit()},error=>{if(onError)onError(error)}));return ()=>{closed=true;stops.forEach(stop=>stop())};
}
async function decideTask({db,sdk,child,day,taskId,status}){if(!['I','R'].includes(child)||!['approved','rejected'].includes(status)||!/^[A-Za-z0-9_-]{1,100}$/.test(taskId))throw Error('INVALID_ARGUMENT');const check=sdk.doc(db,...base,'checkins',`${child}_${day}_${taskId}`),plan=sdk.doc(db,...base,'days',day);return sdk.runTransaction(db,async tx=>{const [c,p]=await Promise.all([tx.get(check),tx.get(plan)]);if(!c.exists()||!p.exists())throw Error('MISSING_CHECKIN');let item=c.data(),task=p.data().tasks[taskId];if(item.cancelled===true)throw Error('CHECKIN_NOT_ACTIVE');if(!task||!task.review)throw Error('NOT_REVIEWABLE');let id=`check-${child}-${day}-${taskId}-${item.attempt}`,ref=sdk.doc(db,...base,'decisions',id),old=await tx.get(ref);if(old.exists())return old.data().status;tx.set(ref,{kind:'checkin',child,day,taskId,attempt:item.attempt,status});return status})}

function monthTaipei(now=new Date()){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit'}).format(now)}
async function decideRequest({db,sdk,id,status,customPoints,now}){
 if(typeof id!=='string'||!id||id.includes('/')||!['approved','rejected'].includes(status))throw Error('INVALID_ARGUMENT');
 const ref=(...p)=>sdk.doc(db,...base,...p),requestRef=ref('requests',id),decisionRef=ref('decisions',id),settingsRef=ref('settings','main'),month=monthTaipei(now);
 const gateRef=ref('guards','balance');
 const snapshot=async()=>{let gate=await sdk.getDocFromServer(gateRef);let groups=await Promise.all(['days','checkins','decisions','ledger','requirements'].map(name=>sdk.getDocsFromServer(sdk.collection(db,...base,name))));let [days,checks,decisions,ledger,requirements]=groups.map(x=>x.docs.map(d=>({...d.data(),id:d.id})));let overrides={};for(let row of requirements)for(let child of ['I','R'])if(Array.isArray(row[child]))overrides[`${child}|${row.id}`]=row[child];let balances=projectFamily({plans:days.map(x=>({day:x.id,tasks:x.tasks})),checkins:checks,decisions,ledger,overrides});return {version:gate.exists()?gate.data().version:0,balances};};
 const run=async()=>{let snap=status==='approved'?await snapshot():null;return sdk.runTransaction(db,async tx=>{
  const [request,old,settings,gate]=await Promise.all([tx.get(requestRef),tx.get(decisionRef),tx.get(settingsRef),tx.get(gateRef)]);if(snap&&(gate.exists()?gate.data().version:0)!==snap.version)throw Error('BALANCE_CHANGED');if(!request.exists()||!settings.exists())throw Error('MISSING_STATE');if(old.exists())throw Error('ALREADY_DECIDED');let r=request.data();if(!['I','R'].includes(r.child)||!['bonus','reward','cash'].includes(r.kind))throw Error('INVALID_REQUEST');let points=0,name='';
  if(status==='approved'){
   if(r.kind==='cash'){let amount=Number(r.detail);if(!/^[1-9]\d*$/.test(r.detail)||!Number.isSafeInteger(amount)||amount>1000000)throw Error('INVALID_AMOUNT');let capRef=ref('cashCaps',`${r.child}_${month}`),cap=await tx.get(capRef),used=cap.exists()?cap.data().used:0,limit=settings.data().caps?.[r.child];if(!Number.isSafeInteger(used)||!Number.isSafeInteger(limit)||used+amount>limit)throw Error('MONTHLY_LIMIT');tx.set(capRef,{child:r.child,month,used:used+amount});points=-10*amount;name=`零用錢 ${amount} 元`}
   else{let legacy=r.importId&&r.legacy,items=r.kind==='bonus'?settings.data().bonus:settings.data().items,item=Array.isArray(items)?items.find(x=>x.id===r.itemId):null;if(legacy){name=String(legacy.name||'');points=r.kind==='bonus'?legacy.points:-legacy.cost}else if(item){name=String(item.name||'');points=r.kind==='bonus'?(item.points||customPoints):-item.cost}else throw Error('ITEM_NOT_FOUND');if(!name||!Number.isSafeInteger(points)||(r.kind==='bonus'&&points<1)||(r.kind==='reward'&&points>=0))throw Error('INVALID_POINTS')}
  }
  if(status==='approved'&&points<0){if(snap.balances[r.child].points < -points)throw Error('INSUFFICIENT_POINTS');tx.set(gateRef,{version:snap.version+1});}
  tx.set(decisionRef,{kind:r.kind,child:r.child,status,requestId:id});if(status==='approved')tx.set(ref('ledger',`request-${id}`),{child:r.child,kind:r.kind,name,points,xp:0,requestId:id,month,engineVersion:2,day:new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(now||new Date())});return {status,points};
 });};
 for(let n=0;n<5;n++){try{return await run()}catch(error){if(error?.message!=='BALANCE_CHANGED'&&error?.code!=='aborted')throw error;if(n===4)throw error}}
}


async function setRequirements({db,sdk,day,requiredI,requiredR}){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Array.isArray(requiredI)||!Array.isArray(requiredR))throw Error('INVALID_ARGUMENT');
 const ref=(...p)=>sdk.doc(db,...base,...p),planRef=ref('days',day),requirementsRef=ref('requirements',day);
 return sdk.runTransaction(db,async tx=>{
  const [planSnap,oldSnap]=await Promise.all([tx.get(planRef),tx.get(requirementsRef)]);if(!planSnap.exists())throw Error('MISSING_PLAN');const tasks=planSnap.data().tasks;
  let input={I:requiredI,R:requiredR},existing=oldSnap.exists()?oldSnap.data():{},snapshots={};
  for(const child of ['I','R']){
   const eligible=Object.entries(tasks).filter(([,t])=>scheduled(t,child,day));let ids=new Set(eligible.map(([id])=>id));if(input[child].some(id=>!ids.has(id))||new Set(input[child]).size!==input[child].length)throw Error('INVALID_REQUIRED');
   let before=Array.isArray(existing[child])?existing[child]:eligible.filter(([,t])=>!Array.isArray(t.requiredFor)||t.requiredFor.includes(child)).map(([id])=>id);
   let checkRefs=before.map(id=>ref('checkins',`${child}_${day}_${id}`)),checks=await Promise.all(checkRefs.map(x=>tx.get(x))),statuses=[];
   for(let n=0;n<before.length;n++){let c=checks[n];if(!c.exists()){statuses.push(false);continue}let task=tasks[before[n]],decisionRef=ref('decisions',`check-${child}-${day}-${before[n]}-${c.data().attempt}`),decision=await tx.get(decisionRef);statuses.push(decision.exists()?decision.data().status==='approved':!task.review)}
   let awardRef=ref('ledger',`attendance-${child}-${day}`),award=await tx.get(awardRef);snapshots[child]={awardRef,freeze:before.length>0&&statuses.every(Boolean)&&!award.exists()};
  }
  for(const child of ['I','R'])if(snapshots[child].freeze)tx.set(snapshots[child].awardRef,{kind:'attendance-frozen',child,day,points:10,xp:0,name:'每日全勤獎勵'});
  tx.set(requirementsRef,{I:requiredI,R:requiredR});
 });
}
export {watchFamily,decideTask,decideRequest,monthTaipei,setRequirements};
