import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { firebaseAttestation } from './firebase-attestation';
import type { AcademicSession } from '../../shared/types';

export const PAGES_CONNECTED = import.meta.env.VITE_CS_PAGES === '1';
export const CONNECTED = PAGES_CONNECTED || import.meta.env.VITE_CS_ACADEMIC === '1';
const base = '/api/academic/v1';
const revoked = 'codesentinel-academic-session-ended';
export const workspaceChanged = 'codesentinel-workspace-changed';
const selection = 'codesentinel-academic-workspace';
const empty: AcademicSession = {account:null,workspaces:[],detective:'rules'};

// Make a same-origin API request with the existing session cookie. Always expect JSON.
export async function request<T>(path: string, options: {method?: string; data?: unknown; signal?: AbortSignal; key?: string} = {}) {
  const {method='GET', data, key, signal} = options;
  const headers = new Headers({Accept:'application/json'});
  if (data !== undefined) headers.set('Content-Type','application/json');
  if (key) headers.set('Idempotency-Key', key);
  if(/^\/(?:firebase|platform)(?:\/|$)/.test(path)) {
    const attestation=await firebaseAttestation();
    if(attestation)headers.set('X-Firebase-AppCheck',attestation);
  }
  const response = await fetch(base + path, {
    method, headers, credentials:'same-origin', cache:'no-store',
    ...(data === undefined ? {} : {body:JSON.stringify(data)}),
    ...(signal ? {signal} : {}),
  });
  const content = response.headers.get('content-type') ?? '';
  if (!content.includes('application/json')) throw new Error('The connected service did not return an API response.');
  const result: unknown = await response.json();
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/firebase/store/') && !['/login','/register','/session'].includes(path)) window.dispatchEvent(new Event(revoked));
    const error = (result as {error?: unknown}).error;
    throw new Error(typeof error === 'string' ? error : 'The service could not complete this request.');
  }
  if (method!=='GET' && path.startsWith('/workspaces/')) {
    window.dispatchEvent(new CustomEvent(workspaceChanged,{detail:path}));
  }
  return result as T;
}

type Context = {
  session: AcademicSession;
  workspaceId: string;
  pending: boolean;
  error: string;
  replaceSession: (session: AcademicSession) => void;
  choose: (id: string) => void;
  refresh: () => Promise<void>;
};
const AcademicContext = createContext<Context>({
  session:empty,workspaceId:'',pending:false,error:'',replaceSession:()=>{},choose:()=>{},refresh:async()=>{},
});
const savedSelection = () => { try { return sessionStorage.getItem(selection) ?? ''; } catch { return ''; } };
export function AcademicProvider({children}: {children:ReactNode}) {
  const [session,setSession] = useState<AcademicSession>(empty);
  const [pending,setPending] = useState(CONNECTED);
  const [error,setError] = useState('');
  const [selected,setSelected] = useState(savedSelection);
  const choose = (id:string) => {
    setSelected(id);
    try { sessionStorage.setItem(selection,id); } catch { /* The workspace remains selected for this render. */ }
  };
  const replaceSession = useCallback((value:AcademicSession) => {
    setSession(value);
    setError('');
    setPending(false);
  }, []);
  const refresh = useCallback(async () => {
    setPending(true);
    try { replaceSession(await request<AcademicSession>('/session')); }
    catch { setError('The connected service is unavailable. You can still use the browser sample.'); setPending(false); }
  }, [replaceSession]);
  useEffect(() => {
    if (!CONNECTED) return;
    const controller = new AbortController();
    const reset = () => setSession(current=>({...current,account:null,workspaces:[]}));
    window.addEventListener(revoked,reset);
    void request<AcademicSession>('/session',{signal:controller.signal}).then(replaceSession).catch(() => {
      if (!controller.signal.aborted) {
        setError('The connected service is unavailable. You can still use the browser sample.');
        setPending(false);
      }
    });
    return () => { controller.abort(); window.removeEventListener(revoked,reset); };
  }, [replaceSession]);
  const workspaceId = session.workspaces.some(workspace => workspace.id === selected) ? selected : session.workspaces[0]?.id ?? '';
  return <AcademicContext.Provider value={{session,workspaceId,pending,error,replaceSession,choose,refresh}}>{children}</AcademicContext.Provider>;
}
export function localContributionReview() {
  const {origin,hostname,port,protocol}=window.location;
  return origin==='http://127.0.0.1:5225'||origin==='http://127.0.0.1:5245'||
    (protocol==='http:'&&hostname==='127.0.0.1'&&Number(port)>=5250&&Number(port)<=5299);
}

export const useAcademic = () => useContext(AcademicContext);
export const academicPath = (workspace: string, path: string) => '/workspaces/' + encodeURIComponent(workspace) + path;
export const humanError = (error:unknown) => error instanceof Error ? error.message : 'The request failed.';

export function useRemote<T>(path: string, retain = false, scope = '') {
  const [revision,setRevision] = useState(0);
  const scopedPath=JSON.stringify([path,scope]);
  const key = scopedPath + '|' + revision;
  const [result,setResult] = useState<{key:string;value?:T;error?:string}>({key:''});
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void request<T>(path,{signal:controller.signal}).then(value => {if(!controller.signal.aborted)setResult({key,value});})
      .catch(error => { if (!controller.signal.aborted) setResult({key,error:humanError(error)}); });
    return () => controller.abort();
  }, [path,key]);
  const reload = useCallback(() => setRevision(value => value+1), []);
  const value=result.key===key||(retain&&result.key.startsWith(scopedPath+'|')) ? result.value : undefined;
  return {value,error:result.key===key ? result.error ?? '' : '',reload,loading: Boolean(path) && result.key!==key&&!value};
}
