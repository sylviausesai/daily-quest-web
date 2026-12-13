// Experimental one-time parent-authorised reset. Never email real passwords.
import {loginHash,randomSyntheticEmail} from '../child-auth.mjs';
const crypto=globalThis.crypto;
function makeToken(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')}
async function beginReset({db,sdk,child}){
 if(!['I','R'].includes(child))throw Error('INVALID_CHILD');const token=makeToken(),root=(...p)=>sdk.doc(db,'families','home',...p),alias=root('aliases',child),tokenRef=root('resetTokens',token),expiresAt=sdk.Timestamp.fromMillis(Date.now()+15*60000);
 await sdk.runTransaction(db,async tx=>{let a=await tx.get(alias);if(!a.exists())throw Error('ACCOUNT_NOT_FOUND');let old=a.data().uid;if(typeof old!=='string'||!old||old.includes('/'))throw Error('INVALID_ACCOUNT');tx.set(tokenRef,{child,expiresAt});tx.delete(alias);tx.delete(root('members',old))});return {token,expiresAt};
}
async function claimReset({db,sdk,auth,authSdk,token,nickname,password}){
 if(!/^[a-f0-9]{32}$/.test(token||''))throw Error('INVALID_RESET_CODE');if(typeof password!=='string'||password.length<8)throw Error('WEAK_PASSWORD');let hash=await loginHash(nickname),root=(...p)=>sdk.doc(db,'families','home',...p),tokenRef=root('resetTokens',token),tokenSnap=await sdk.getDoc(tokenRef);if(!tokenSnap.exists())throw Error('RESET_CODE_NOT_FOUND');let child=tokenSnap.data().child;if(!['I','R'].includes(child))throw Error('INVALID_RESET_CODE');let email=randomSyntheticEmail(),cred=await authSdk.createUserWithEmailAndPassword(auth,email,password),uid=cred.user.uid;
 try{await sdk.runTransaction(db,async tx=>{let alias=root('aliases',child),other=root('aliases',child==='I'?'R':'I'),[tok,own,otherSnap]=await Promise.all([tx.get(tokenRef),tx.get(alias),tx.get(other)]);if(!tok.exists()||own.exists())throw Error('RESET_CODE_USED');if(otherSnap.exists()&&otherSnap.data().loginHash===hash)throw Error('NAME_IN_USE');tx.set(alias,{uid,email,loginHash:hash,resetToken:token});tx.set(root('members',uid),{childId:child,resetToken:token});tx.delete(tokenRef)})}catch(error){try{await authSdk.deleteUser(cred.user)}catch{}throw error}
 let profileSaved=true;try{await sdk.setDoc(root('profiles',child),{nickname:nickname.normalize('NFKC').trim()})}catch{profileSaved=false}return {child,uid,profileSaved};
}
export {beginReset,claimReset};
