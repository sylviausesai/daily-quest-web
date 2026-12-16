// Experimental restore into an empty cloud database. It never restores passwords.
const groups=['checks','decisions','requests','ledger','requirements','legacy','cashCaps'];
function plain(v){if(!v||typeof v!=='object'||Array.isArray(v))throw Error('INVALID_BACKUP');return v}
function id(v){if(typeof v!=='string'||!v||v.length>400||v.includes('/'))throw Error('INVALID_ID');return v}
function unpack(row){let {...copy}=plain(row);id(copy.id);delete copy.id;return copy}
function mapTimestamp(value,sdk){if(Array.isArray(value))return value.map(v=>mapTimestamp(v,sdk));if(value&&typeof value==='object'){if(Number.isSafeInteger(value.seconds)&&Number.isSafeInteger(value.nanoseconds)&&Object.keys(value).every(k=>['seconds','nanoseconds','type'].includes(k)))return new sdk.Timestamp(value.seconds,value.nanoseconds);return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,mapTimestamp(v,sdk)]))}return value}
async function restoreCloud({db,sdk,data,month,importId}){
 if(!/^[A-Za-z0-9_-]{1,60}$/.test(importId||'')||!/^\d{4}-\d{2}$/.test(month||''))throw Error('INVALID_ARGUMENT');plain(data);if(data.schema!=='daily-quest-cloud-backup-v1')throw Error('INVALID_BACKUP');plain(data.schedule);plain(data.schedule.tasks);plain(data.settings);plain(data.profiles);if(!Array.isArray(data.plans)||groups.some(g=>!Array.isArray(data[g])))throw Error('INVALID_BACKUP');
 const collections={checks:'checkins',decisions:'decisions',requests:'requests',ledger:'ledger',requirements:'requirements',legacy:'legacyRecords',cashCaps:'cashCaps'},base=['families','home'],ref=(...p)=>sdk.doc(db,...base,...p),writes=[],keys=new Set();
 function add(path,value){let key=path.join('/');if(keys.has(key))throw Error('DUPLICATE_ID');keys.add(key);writes.push({path,value})}
 add(['settings','schedule'],data.schedule);add(['settings','main'],data.settings);
 for(let [child,profile] of Object.entries(data.profiles)){if(!['I','R'].includes(child))throw Error('INVALID_PROFILE');add(['profiles',child],plain(profile))}
 for(const p of data.plans){if(!/^\d{4}-\d{2}-\d{2}$/.test(p.day||''))throw Error('INVALID_DAY');add(['days',p.day],{tasks:plain(p.tasks),createdAt:sdk.serverTimestamp(),importId})}
 for(const group of groups){for(const row of data[group]){let identifier=id(row.id),value=mapTimestamp(unpack(row),sdk);if(group==='ledger'||group==='requirements')value.importId=importId;if(group==='cashCaps'){if(value.month!==month)continue;value.importId=importId}if(group==='checks'){if(identifier!==`${value.child}_${value.day}_${value.taskId}`||!['I','R'].includes(value.child)||!Number.isSafeInteger(value.attempt)||value.attempt<1)throw Error('INVALID_CHECKIN');value={child:value.child,day:value.day,taskId:value.taskId,attempt:value.attempt,createdAt:sdk.serverTimestamp(),importId,...(value.cancelled===true?{cancelled:true}:{}),...(value.attendanceRecalculate===true?{attendanceRecalculate:true}:{}),...(value.openingCorrection?{openingCorrection:value.openingCorrection}:{}),...(value.attendanceCorrection!==undefined?{attendanceCorrection:value.attendanceCorrection}:{})}}add([collections[group],identifier],value)}}
 if(writes.length>400)throw Error('BACKUP_TOO_LARGE');
 // Refuse a nonempty target. The settings sentinel prevents concurrent imports.
 for(const name of ['days','checkins','decisions','requests','ledger','requirements','legacyRecords','cashCaps','profiles']){const snap=await sdk.getDocsFromServer(sdk.query(sdk.collection(db,...base,name),sdk.limit(1)));if(!snap.empty)throw Error('CLOUD_NOT_EMPTY')}
 await sdk.runTransaction(db,async tx=>{let [schedule,main,marker]=await Promise.all([tx.get(ref('settings','schedule')),tx.get(ref('settings','main')),tx.get(ref('imports',importId))]);if(schedule.exists()||main.exists()||marker.exists())throw Error('CLOUD_NOT_EMPTY');for(const write of writes)tx.set(ref(...write.path),write.value);tx.set(ref('imports',importId),{kind:'cloud-restore',month,count:writes.length})});return {count:writes.length};
}
export {restoreCloud};
