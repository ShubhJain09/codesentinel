import { initializeApp } from 'firebase/app';
import { browserPopupRedirectResolver, GoogleAuthProvider, GithubAuthProvider, initializeAuth, inMemoryPersistence, linkWithPopup, signInWithPopup, signOut } from 'firebase/auth';
import type { AuthProvider } from '../../../shared/types';
import { request } from '../client';

type WebConfig={apiKey:string;authDomain:string;projectId:string;appId:string;google:boolean;github:boolean};
let pending:ReturnType<typeof initialize>|undefined;
async function initialize() {
  const {apiKey,authDomain,projectId,appId}=await request<WebConfig>('/firebase/web-config');
  if(projectId!=='codesentinel-d67ca'||authDomain!=='codesentinel-d67ca.firebaseapp.com')throw new Error('Firebase sign-in configuration did not match the workspace.');
  return initializeAuth(initializeApp({apiKey,authDomain,projectId,appId},'codesentinel-viva-auth'),
    {persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});
}
export function prepareFirebasePopup() {
  pending??=initialize().catch(error=>{pending=undefined;throw error;});
  return pending;
}

function providerFor(kind:AuthProvider) {
  const provider=kind==='google'?new GoogleAuthProvider():new GithubAuthProvider();
  if(provider instanceof GithubAuthProvider)provider.addScope('user:email');
  else provider.setCustomParameters({prompt:'select_account'});
  return provider;
}
export async function firebasePopup(auth:Awaited<ReturnType<typeof initialize>>,kind:AuthProvider) {
  const result=await signInWithPopup(auth,providerFor(kind));
  try{
    const user=result.user;
    return {idToken:await user.getIdToken(),name:user.displayName??'',email:user.email??'',verified:user.emailVerified};
  }finally{await signOut(auth);}
}

export async function beginFirebaseLink(auth:Awaited<ReturnType<typeof initialize>>,original:AuthProvider,target:AuthProvider) {
  const initial=await signInWithPopup(auth,providerFor(original));
  const uid=initial.user.uid;
  try{
    const idToken=await initial.user.getIdToken();
    await request('/firebase/link-check',{method:'POST',data:{idToken,provider:target}});
    return {
      cancel:()=>signOut(auth),
      async finish(){
        const user=auth.currentUser;
        try {
          if(!user||user.uid!==uid)throw new Error('Confirm your existing identity again.');
          const linked=await linkWithPopup(user,providerFor(target)).catch(error=>{
            if((error as {code?:unknown})?.code!=='auth/provider-already-linked')throw error;
            return {user};
          });
          if(linked.user.uid!==uid)throw new Error('Firebase returned a different account.');
          await request('/firebase/link-provider',{method:'POST',data:{idToken,provider:target}});
        }finally{await signOut(auth);}
      },
    };
  }catch(error){await signOut(auth);throw error;}
}

export function firebasePopupError(error:unknown) {
  const code=(error as {code?:unknown}|null)?.code;
  switch(code){
    case 'auth/user-mismatch': return 'Choose the Firebase account already linked to this workspace.';
    case 'auth/popup-closed-by-user': return 'The sign-in popup was closed. Try again when you’re ready.';
    case 'auth/popup-blocked': return 'Allow popups for this site and try again.';
    case 'auth/unauthorized-domain': return 'This host is unavailable for Firebase sign-in.';
    case 'auth/account-exists-with-different-credential':
    case 'auth/credential-already-in-use': return 'Sign in with the provider already associated with your account. Matching email addresses do not link accounts.';
    case 'auth/operation-not-allowed': return 'This provider is currently unavailable in Firebase.';
    case 'auth/network-request-failed': return 'Firebase could not connect. Check your connection and try again.';
    default:return 'The provider sign-in could not be completed.';
  }
}
