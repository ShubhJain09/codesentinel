export type Surface = 'auth' | 'onboarding' | 'overview' | 'detective' | 'studio';
export type Activity = 'idle' | 'attention' | 'reading' | 'investigating' | 'risk' | 'preparing'
  | 'approval' | 'verifying' | 'verified' | 'interrupted' | 'welcome' | 'privacy' | 'waiting'
  | 'concern' | 'confirmed' | 'explaining' | 'considering' | 'selected' | 'presenting' | 'ready' | 'testing'
  | 'scanSetup' | 'scanRunning' | 'scanComplete';

export const activityLabels: Record<Activity, string> = {
  idle: 'Idle',
  attention: 'Attentive',
  reading: 'Reading sample files',
  investigating: 'Investigating scanner evidence',
  risk: 'Scanner evidence attached',
  preparing: 'Preparing a local proposal',
  approval: 'Waiting for approval',
  verifying: 'Running local verification',
  verified: 'Local verification completed',
  interrupted: 'Activity interrupted',
  welcome: 'Welcoming',
  privacy: 'Looking away',
  waiting: 'Waiting for this step',
  concern: 'Review the form',
  confirmed: 'Step complete',
  explaining: 'Presenting the response',
  considering: 'Preparing the response',
  selected: 'Repository selected',
  presenting: 'Review available findings',
  ready: 'Environment ready',
  testing: 'Running simulated tests',
  scanSetup: 'Open scan setup',
  scanRunning: 'Scan running',
  scanComplete: 'Scan complete',
};

type Playback = 'hold' | 'once';
export type Cue = { clip: string; playback: Playback; rate?:number };
const once = (clip: string): Cue => ({clip, playback:'once'});
const hold = (clip: string, rate=1): Cue => ({clip, playback:'hold',rate});

const auth = {
  idle: once('Auth Rest'),
  welcome: once('Auth Welcome'),
  attention: once('Auth Listen'),
  privacy: hold('Auth Privacy'),
  waiting: hold('Auth Wait'),
  concern: once('Auth Concern'),
  confirmed: once('Auth Confirm'),
  interrupted: once('Auth Concern'),
};
const cues: Record<Surface, {idle: Cue} & Partial<Record<Activity, Cue>>> = {
  auth,
  onboarding: auth,
  overview: {
    idle: once('Overview Rest'),
    attention: once('Overview Check'),
    selected: once('Overview Select'),
    presenting: once('Overview Address'),
    risk: once('Overview Address'),
    interrupted: once('Overview Select'),
    scanSetup: once('Overview Check'),
    scanRunning: hold('Overview Check'),
    scanComplete: once('Overview Forward'),
  },
  detective: {
    idle: once('Detective Rest'),
    attention: once('Detective Listen'),
    reading: hold('Detective Read'),
    considering: hold('Detective Consider'),
    investigating: hold('Detective Inspect',1.95),
    risk: once('Detective Discover'),
    preparing: hold('Detective Draft'),
    approval: hold('Detective Wait'),
    verifying: hold('Detective Inspect'),
    verified: once('Detective Result Pass'),
    concern: once('Detective Result Fail'),
    interrupted: once('Detective Cancel'),
    explaining: once('Detective Explain'),
  },
  studio: {
    idle: once('Studio Rest'),
    attention: hold('Studio Prepare'),
    ready: once('Studio Ready'),
    reading: once('Studio Read'),
    investigating: once('Studio Inspect'),
    risk: once('Studio Evidence'),
    preparing: hold('Studio Draft',1.55),
    approval: hold('Studio Wait'),
    testing: hold('Studio Test'),
    verifying: hold('Studio Verify',1.35),
    verified: hold('Studio Result Pass'),
    concern: hold('Studio Result Fail'),
    interrupted: hold('Studio Result Fail'),
  },
};

export const cueFor = (surface: Surface, activity: Activity) => cues[surface][activity] ?? cues[surface].idle;
export const availableActivities = (surface: Surface) => Object.keys(cues[surface]) as Activity[];
export function authActivity(focus: 'ordinary' | 'password' | null, busy: boolean, error: boolean, confirmed: boolean): Activity {
  if (busy) return 'waiting';
  if (confirmed) return 'confirmed';
  if (focus==='password') return 'privacy';
  if (error) return 'concern';
  return focus?'attention':'idle';
}

export function studioActivity({starting, ready, checking, approval, drafting=false, reaction}: {
  starting:boolean; ready:boolean; checking: 'verifying' | 'testing' | false; approval:boolean; drafting?:boolean; reaction:Activity;
}): Activity {
  if (starting) return 'attention';
  if (!ready) return 'interrupted';
  if (checking) return checking;
  if (reaction==='verified'||reaction==='interrupted') return reaction;
  if (approval) return 'approval';
  return drafting?'preparing':reaction;
}
