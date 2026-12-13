// Prototype. Requires parent-controlled provisioning and integration before use.
// SDK is injected so the same code can be exercised against local emulators.
const crypto=globalThis.crypto;
const utf8=new TextEncoder();
function canonicalName(name) {
  if(typeof name!=='string')throw Error('INVALID_NAME');
  const value=name.normalize('NFKC').trim().toLowerCase();
  if(value.length<1||value.length>20)throw Error('INVALID_NAME');
  return value;
}
async function loginHash(name) {
  const data=utf8.encode(canonicalName(name));
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  return Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
}
function randomSyntheticEmail() {
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  const random=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
  return `child-${random}@daily-quest.invalid`;
}
async function childEmail(child,password) {
 if(!['I','R'].includes(child)||typeof password!=='string'||password.length<8)throw Error('INVALID_LOGIN');
 const key=await crypto.subtle.importKey('raw',utf8.encode(password),'PBKDF2',false,['deriveBits']);
 const bytes=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:utf8.encode('daily-quest-e26d4:'+child),iterations:120000},key,256));
 return `child-${Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('').slice(0,56)}@daily-quest.invalid`;
}
async function provisionChild({db,secondaryAuth,sdk,authSdk,child,nickname,password}) {
 const email=await childEmail(child,password); canonicalName(nickname);
 const alias=sdk.doc(db,'families','home','aliases',child);
 const cred=await authSdk.createUserWithEmailAndPassword(secondaryAuth,email,password);
 try{await sdk.runTransaction(db,async tx=>{const existing=await tx.get(alias);tx.set(alias,{uid:cred.user.uid,email});tx.set(sdk.doc(db,'families','home','members',cred.user.uid),{childId:child});tx.set(sdk.doc(db,'families','home','profiles',child),{nickname:nickname.normalize('NFKC').trim()});if(existing.exists()&&existing.data().uid!==cred.user.uid)tx.delete(sdk.doc(db,'families','home','members',existing.data().uid));})}catch(error){try{await authSdk.deleteUser(cred.user)}catch{}throw error}finally{await authSdk.signOut(secondaryAuth)}return {uid:cred.user.uid};
}
async function signInChild({db,auth,sdk,authSdk,child,password}) {
 const email=await childEmail(child,password);const result=await authSdk.signInWithEmailAndPassword(auth,email,password);
 const membership=await sdk.getDoc(sdk.doc(db,'families','home','members',result.user.uid));
 if(!membership.exists()||membership.data().childId!==child){await authSdk.signOut(auth);throw Error('ACCESS_REVOKED')}
 return {child,uid:result.user.uid};
}
async function renameChild({db,auth,sdk,child,nickname}) {
 if(!['I','R'].includes(child)||!auth.currentUser)throw Error('INVALID_CHILD');canonicalName(nickname);
 await sdk.setDoc(sdk.doc(db,'families','home','profiles',child),{nickname:nickname.normalize('NFKC').trim()});
}
export {canonicalName,loginHash,randomSyntheticEmail,childEmail,provisionChild,signInChild,renameChild};
