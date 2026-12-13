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
async function provisionChild({db,secondaryAuth,sdk,authSdk,child,nickname,password}) {
  if(!['I','R'].includes(child))throw Error('INVALID_CHILD');
  if(typeof password!=='string'||password.length<8)throw Error('WEAK_PASSWORD');
  const hash=await loginHash(nickname);
  const alias=sdk.doc(db,'families','home','aliases',child);
  const other=sdk.doc(db,'families','home','aliases',child==='I'?'R':'I');
  const email=randomSyntheticEmail();
  const cred=await authSdk.createUserWithEmailAndPassword(secondaryAuth,email,password);
  try {
    await sdk.runTransaction(db,async tx=>{
      const [existing,otherSnap]=await Promise.all([tx.get(alias),tx.get(other)]);
      if(otherSnap.exists()&&otherSnap.data().loginHash===hash)throw Error('NAME_IN_USE');
      tx.set(alias,{uid:cred.user.uid,email,loginHash:hash});
      tx.set(sdk.doc(db,'families','home','members',cred.user.uid),{childId:child});
      tx.set(sdk.doc(db,'families','home','profiles',child),{nickname:nickname.normalize('NFKC').trim()});
      if(existing.exists()&&existing.data().uid!==cred.user.uid)tx.delete(sdk.doc(db,'families','home','members',existing.data().uid));
    });
  } catch(error) {
    try { await authSdk.deleteUser(cred.user); } catch { /* report original failure */ }
    throw error;
  } finally { await authSdk.signOut(secondaryAuth); }
  return {uid:cred.user.uid};
}
async function signInChild({db,auth,sdk,authSdk,nickname,password}) {
  const hash=await loginHash(nickname);
  const aliases=await Promise.all(['I','R'].map(child=>sdk.getDoc(sdk.doc(db,'families','home','aliases',child))));
  const matches=aliases.filter(x=>x.exists()&&x.data().loginHash===hash);
  if(matches.length!==1)throw Error('INVALID_LOGIN');
  const account=matches[0].data();
  const result=await authSdk.signInWithEmailAndPassword(auth,account.email,password);
  if(result.user.uid!==account.uid){await authSdk.signOut(auth);throw Error('INVALID_LOGIN');}
  const membership=await sdk.getDoc(sdk.doc(db,'families','home','members',result.user.uid));
  if(!membership.exists()){await authSdk.signOut(auth);throw Error('ACCESS_REVOKED');}
  return {child:membership.data().childId,uid:result.user.uid};
}
async function renameChild({db,auth,sdk,child,nickname}) {
 if(!['I','R'].includes(child)||!auth.currentUser)throw Error('INVALID_CHILD');
 const hash=await loginHash(nickname),current=sdk.doc(db,'families','home','aliases',child),other=sdk.doc(db,'families','home','aliases',child==='I'?'R':'I');
 await sdk.runTransaction(db,async tx=>{let [own,otherSnap]=await Promise.all([tx.get(current),tx.get(other)]);if(!own.exists()||own.data().uid!==auth.currentUser.uid)throw Error('ACCESS_REVOKED');if(otherSnap.exists()&&otherSnap.data().loginHash===hash)throw Error('NAME_IN_USE');tx.update(current,{loginHash:hash});tx.set(sdk.doc(db,'families','home','profiles',child),{nickname:nickname.normalize('NFKC').trim()})});
}
export {canonicalName,loginHash,randomSyntheticEmail,provisionChild,signInChild,renameChild};
