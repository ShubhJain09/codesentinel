import { useEffect, useState } from 'react';

export const runtimes = ['Node 20 · npm','TypeScript · tsx','Python 3.12'] as const;
export type Runtime = (typeof runtimes)[number];
type Phase = 'not-started' | 'starting' | 'ready' | 'failed' | 'cancelled' | 'stopped' | 'resuming';
type Environment = { phase: Phase; stage: number };

export const stages = ['Allocating isolated sandbox','Cloning working copy','Installing dependencies','Starting language services'] as const;
export const environmentLabels: Record<Phase, string> = {
  'not-started':'Environment not started', starting:'Starting environment', ready:'Environment ready', failed:'Initialization failed',
  cancelled:'Initialization cancelled', stopped:'Environment stopped', resuming:'Resuming environment',
};
const interval = 550;
const environments = new Map<string, Environment>();

export function workspaceEnvironments(scope: string, workspace: string) {
  return [...environments.entries()].flatMap(([id,info])=>{
    const [copy,runtime,template]=JSON.parse(id) as [string,Runtime,string];
    const [owner,org,repo,branch]=JSON.parse(copy) as [string,string,string,string];
    return owner===scope&&org===workspace ? [{id,repo,branch,runtime,template,...info}] : [];
  });
}
export function stopWorkspaceEnvironment(id: string) {
  const previous=environments.get(id);
  if(previous) environments.set(id,{...previous,phase:'stopped'});
}
const failures = new Set<string>();

export function useEnvironment(key: string, demoFailure: boolean) {
  const [entry, setEntry] = useState((): Environment => {
    const previous = environments.get(key);
    return previous?.phase === 'starting' || previous?.phase === 'resuming' ? {phase:'resuming', stage:0}
      : previous ?? {phase:'starting', stage:0};
  });
  const running = entry.phase === 'starting' || entry.phase === 'resuming';
  useEffect(() => {
    environments.set(key, entry);
    if (!running) return;
    const timer = setTimeout(() => {
      if (demoFailure && entry.stage === 1 && !failures.has(key)) {
        failures.add(key);
        setEntry({...entry, phase:'failed'});
      } else {
        const stage = entry.stage + 1;
        setEntry({stage, phase:stage === stages.length ? 'ready' : entry.phase});
      }
    }, interval);
    return () => clearTimeout(timer);
  },[key, entry, running, demoFailure]);
  return {
    ...entry, running,
    cancel: () => setEntry(current => current.phase === 'starting' || current.phase === 'resuming' ? {...current,phase:'cancelled'} : current),
    stop: () => setEntry(current => current.phase === 'ready' ? {...current,phase:'stopped'} : current),
    restart: () => setEntry(current => ({stage:0, phase:current.phase==='stopped'?'resuming':'starting'})),
  };
}

export function environmentMetadata(runtime: Runtime, template: string) {
  const name = template==='Standard'?'Standard template':template;
  const manager = runtime.startsWith('Python') ? ' · pip' : runtime.startsWith('TypeScript') ? ' · npm' : '';
  return `${name} · ${runtime}${manager} · 2 vCPU · 4 GB · registry-only network`;
}
