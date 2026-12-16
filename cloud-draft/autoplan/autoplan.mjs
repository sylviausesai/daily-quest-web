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
async function cancelCheck({db,sdk,child,day,taskId}){
 if(!['I','R'].includes(child)||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^[A-Za-z0-9_-]{1,100}$/.test(taskId))throw Error('INVALID_ARGUMENT');
 const root=(...p)=>sdk.doc(db,'families','home',...p),id=`${child}_${day}_${taskId}`,ref=root('checkins',id),gate=root('guards','balance'),frozen=root('ledger',`attendance-${child}-${day}`);
 return sdk.runTransaction(db,async tx=>{let [c,g,a]=await Promise.all([tx.get(ref),tx.get(gate),tx.get(frozen)]);if(!c.exists()||c.data().cancelled===true)throw Error('CHECKIN_NOT_ACTIVE');let prior=await tx.get(root('decisions',`check-${child}-${day}-${taskId}-${c.data().attempt}`));let imported=prior.exists()&&prior.data().countedInOpening===true, legacyAttendance=a.exists()&&a.data().kind==='legacy-attendance'&&c.data().attendanceCorrection===undefined;let verified=imported||legacyAttendance?await tx.get(root('legacyCorrections',id)):null;if((imported||legacyAttendance)&&(!verified.exists()||verified.data().attempt!==c.data().attempt))throw Error('IMPORTED_CHECK_REVIEW_REQUIRED');let patch={cancelled:true,attendanceRecalculate:true};if(imported)patch.openingCorrection={points:verified.data().points,xp:verified.data().xp,attempt:c.data().attempt};if(legacyAttendance)patch.attendanceCorrection=verified.data().attendancePoints;let version=g.exists()?g.data().version:0;if(!Number.isSafeInteger(version)||version<0)throw Error('INVALID_GUARD');tx.update(ref,patch);tx.set(gate,{version:version+1,checkId:id});});
}
export {dateTaipei,ensureToday,check,cancelCheck};
