import { useSyncExternalStore } from 'react';

export type DemoRole = 'Member' | 'Security reviewer' | 'Admin' | 'Owner';
export type DemoMember = { id: string; name: string; role: DemoRole; team: string };
export type DemoInvite = { id: string; label: string; role: DemoRole; team: string; status: 'pending' | 'revoked' };
export type DemoOrg = { id: string; name: string; description: string; repos: string[]; members: DemoMember[]; invites: DemoInvite[]; teams: string[]; audit: { text: string; at: string }[] };
export type DemoProfile = { name: string; username: string; bio: string; location: string; visibility: 'Private' | 'Workspace' | 'Public'; avatar?: string; role?: string; website?: string };
type DemoState = {
  signedIn: boolean;
  profile: DemoProfile;
  workspace: string;
  orgs: DemoOrg[];
  prefs: Record<string, boolean | string>;
};
const key = 'codesentinel.frontend.demo.v1';
const initial: DemoState = {
  signedIn: false,
  profile: {name:'Mira Kovač',username:'mira-demo',bio:'Working on secure developer workflows.',location:'',visibility:'Private'},
  workspace:'sample',
  orgs:[
    {id:'sample',name:'Sample workspace',description:'Accounts, billing and documentation scanner fixtures.',repos:['demo-auth-service','billing-api','docs-site'],
      members:[{id:'local',name:'Local reviewer',role:'Owner',team:'Platform'},{id:'demo-reviewer',name:'Jordan · demo',role:'Security reviewer',team:'Platform'}],invites:[],teams:['Platform'],audit:[]},
    {id:'personal',name:'Personal workspace',description:'Your private demonstration workspace.',repos:['billing-api'],members:[{id:'local',name:'Local reviewer',role:'Owner',team:''}],invites:[],teams:[],audit:[]},
    {id:'northstar',name:'Northstar Docs',description:'Documentation security review demonstration.',repos:['docs-site'],
      members:[{id:'local',name:'Local reviewer',role:'Owner',team:'Documentation'}],invites:[],teams:['Documentation'],audit:[]},
  ],
  prefs:{},
};

function read(storageKey: string, fallback: DemoState): DemoState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (saved && typeof saved.workspace==='string' && Array.isArray(saved.orgs) && saved.profile && saved.prefs) return saved as DemoState;
  } catch {
    // The demo remains usable for this session when storage is blocked.
  }
  return fallback;
}

let scope = 'sample';
let current = {...read(key, initial), signedIn: false};
const listeners = new Set<() => void>();
const listen = (callback: () => void) => { listeners.add(callback); return () => { listeners.delete(callback); }; };
const snapshot = () => current;
export const useDemo = () => useSyncExternalStore(listen,snapshot);

export function demoScope() { return scope; }

export function activateDemoScope(id: string, identity?: { name: string; username: string }) {
  if (scope === id) return;
  scope = id;
  if (!identity) current = {...read(key, initial), signedIn:false};
  else {
    const personal = {id:'personal', name:'Personal workspace', description:'Your local demonstration workspace.', repos:[], members:[{id:'local', name:identity.name, role:'Owner' as const, team:''}], invites:[], teams:[], audit:[]};
    const empty: DemoState = {signedIn:true, profile:{...identity, bio:'', location:'', visibility:'Private'}, workspace:'personal', orgs:[personal], prefs:{}};
    const saved=read(`${key}.${id}`, empty);
    const start=saved.orgs.find(org=>org.id===saved.prefs.defaultWorkspace);
    current = {...saved, workspace:start?.id??saved.workspace, signedIn:true};
  }
  listeners.forEach(callback=>callback());
}

export function updateDemo(next: (state: DemoState) => DemoState) {
  current = next(current);
  try { localStorage.setItem(scope==='sample'?key:`${key}.${scope}`,JSON.stringify({...current, profile:{...current.profile, avatar:undefined}})); } catch { /* Keep the in-memory demo state. */ }
  listeners.forEach(callback=>callback());
}

export function selectWorkspace(id: string) {
  updateDemo(state=>state.orgs.some(org=>org.id===id)?{...state,workspace:id}:state);
}

export function activeWorkspace(state: DemoState) {
  return state.orgs.find(org=>org.id===state.workspace) ?? initial.orgs[0]!;
}

export function savePreference(name: string, value: boolean | string) {
  updateDemo(state => ({...state, prefs:{...state.prefs,[name]:value}}));
}

export function reviseOrganization(id: string, text: string, revise: (org:DemoOrg)=>DemoOrg) {
  updateDemo(state=>({...state,orgs:state.orgs.map(org=>org.id!==id?org:{
    ...revise(org),audit:[{text,at:new Date().toISOString()},...org.audit].slice(0,80),
  })}));
}

export function createOrganization(name: string, id: string, repos: string[] = [], role: DemoRole = 'Owner') {
  if (current.orgs.some(org=>org.id===id)) return false;
  updateDemo(state=>({...state,workspace:id,orgs:[...state.orgs,{
    id,name,description:'A browser-local demonstration organization.',repos,
    members:[{id:'local',name:state.profile.name,role,team:''}],invites:[],teams:[],
    audit:[{text:'Created this demo organization',at:new Date().toISOString()}],
  }]}));
  return true;
}
