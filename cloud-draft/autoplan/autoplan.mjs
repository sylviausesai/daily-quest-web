// EXPERIMENTAL. Firebase rules validate every snapshot against parent-owned settings.
function dateTaipei(now=new Date()){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(now)}
async function ensureToday({db,sdk}){
 const day=dateTaipei(),base=['families','home'],schedule=sdk.doc(db,...base,'settings','schedule'),plan=sdk.doc(db,...base,'days',day);
 try{await sdk.runTransaction(db,async tx=>{let [p,s]=await Promise.all([tx.get(plan),tx.get(schedule)]);if(p.exists())return;if(!s.exists())throw Error('MISSING_SCHEDULE');tx.set(plan,{tasks:s.data().tasks,createdAt:sdk.serverTimestamp()})})}
 catch(error){if(error?.code!=='permission-denied')throw error;let found=await sdk.getDoc(plan);if(!found.exists())throw error}
 return day;
}
async function check({db,sdk,child,day,taskId}){
 if(!['I','R'].includes(child)||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^[A-Za-z0-9_-]{1,100}$/.test(taskId))throw Error('INVALID_ARGUMENT');
 let ref=sdk.doc(db,'families','home','checkins',`${child}_${day}_${taskId}`);
 await sdk.setDoc(ref,{child,day,taskId,attempt:1,createdAt:sdk.serverTimestamp()});
}
export {dateTaipei,ensureToday,check};
