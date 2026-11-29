import { useSyncExternalStore } from 'react';
import type { ScanResult } from '../../lib/scanner';

type Status = 'running' | ScanResult['outcome']['kind'];
type ScanActivity = {status:Status; at:number};
const current=new Map<string,ScanActivity>();
const listeners=new Set<()=>void>();

function publish(scope:string,event:ScanActivity) {
  current.set(scope,event);
  listeners.forEach(listener=>listener());
}

function subscribe(listener:()=>void) {
  listeners.add(listener);
  return ()=>listeners.delete(listener);
}

export function useScanActivity(scope:string) {
  return useSyncExternalStore(subscribe,()=>current.get(scope));
}

export function startScanActivity(scope:string) {
  const start:ScanActivity={status:'running',at:Date.now()};
  publish(scope,start);
  return (status:Exclude<Status,'running'>)=>{
    if(current.get(scope)===start) publish(scope,{status,at:Date.now()});
  };
}
