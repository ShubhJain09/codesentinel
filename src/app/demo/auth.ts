import { useSyncExternalStore } from 'react';
import { activateDemoScope } from './state';

export type Provider = 'email' | 'google' | 'github';
type Account = { id: string; provider: Provider; suggestedName?: string; eligibility?: 'eligible' | 'guardian' | 'restricted'; name?: string; username?: string; twoFactor?: boolean };
type Challenge = { account: Account; kind: 'verify' | 'twofa'; remember?: boolean };
type Session = { account?: Account; challenge?: Challenge; reason?: 'expired' | 'signed-out'; expiresAt?: number; remember?: boolean };
type DemoPolicy = { independent: number; guardian: number };

// Demonstration scenarios only. Production thresholds and region lookup are deferred.
export const demonstrationPolicy: DemoPolicy = { independent: 16, guardian: 13 };
export const demoPassword = 'CodeSentinel-demo-only';
export const demoCode = '246810';
const ttl = 8 * 60 * 60 * 1000;
const rememberedTtl = 30 * 24 * 60 * 60 * 1000;
const key = 'codesentinel.demo.account-session.v2';
const directoryKey = 'codesentinel.demo.account-directory.v2';
const sampleKey = import.meta.env.VITE_CS_PAGES === '1'
  ? 'codesentinel.pages.explicit-sample.v1' : 'codesentinel.demo.explicit-sample.v2';
const returning: Account = { id:'returning', provider:'email', name:'Ellis Morgan', username:'ellis-demo', eligibility:'eligible' };
const incomplete: Account = { id:'incomplete', provider:'github', suggestedName:'Robin Vale', eligibility:'eligible' };
const reserved = new Set(['admin','api','app','codesentinel','detective','help','root','security','settings','studio','support','system','www']);

function read<T>(storage: 'localStorage' | 'sessionStorage', name: string, fallback: T): T {
  try { return JSON.parse(window[storage].getItem(name) ?? 'null') as T ?? fallback; } catch { return fallback; }
}

function write(storage: 'localStorage' | 'sessionStorage', name: string, value: unknown) {
  try { window[storage].setItem(name, JSON.stringify(value)); } catch { /* Keep state in this tab. */ }
}

export const onboardingStep = (account: Account) => {
  if (account.eligibility === 'restricted' || account.eligibility === 'guardian') return 'restricted';
  if (account.eligibility !== 'eligible') return 'age';
  if (!account.name) return 'profile';
  return account.username ? 'done' : 'username';
};

const saved = read<Session|null>('sessionStorage', key, null) ?? read<Session>('localStorage', key, {});
let session: Session = saved.expiresAt && saved.expiresAt <= Date.now() ? { reason:'expired' } : saved;
let sample = read('sessionStorage', sampleKey, false);
let directory = read<Record<string, Account>>('localStorage', directoryKey, {});
let current = { ...session, sample };
const listeners = new Set<() => void>();
let expiry: ReturnType<typeof setTimeout> | undefined;

function reconcile() {
  const account = session.account;
  if (!sample && account?.name && account.username && onboardingStep(account) === 'done') {
    activateDemoScope(account.id, {name:account.name, username:account.username});
  } else activateDemoScope('sample');
  clearTimeout(expiry);
  if (session.expiresAt) expiry = setTimeout(()=>{
    if (session.expiresAt && session.expiresAt <= Date.now()) expire();
    else reconcile();
  },Math.min(2_147_483_647, Math.max(0, session.expiresAt - Date.now())));
}
reconcile();

function publish(next: Session, explicitSample: boolean = false) {
  session = next;
  sample = explicitSample;
  current = { ...session, sample };
  write('sessionStorage', key, session);
  if (!sample) write('localStorage', key, session.remember ? session : null);
  write('sessionStorage', sampleKey, sample);
  reconcile();
  listeners.forEach(callback => callback());
}

const subscribe = (callback: () => void) => {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
};

export const useAuth = () => useSyncExternalStore(subscribe, () => current);
export function enterSample() { publish(session, true); }
export function leaveSample() { if (sample) publish(session); }
export function signOut() { publish({reason:'signed-out'}); }
export function expire() { publish({reason:'expired'}); }

function remember(account: Account) {
  directory = {...directory, [account.id]:account};
  write('localStorage', directoryKey, directory);
}

function authenticate(account: Account, remember = false) {
  publish({account, expiresAt:Date.now()+(remember?rememberedTtl:ttl), remember});
  return onboardingStep(account);
}

export const safeDestination = (value: string | null) => {
  if (!value || !/^\/app(?:\/|[?#]|$)/.test(value) || /[\\\u0000-\u0020]/.test(value)) return '/app';
  try {
    const url = new URL(value, 'https://codesentinel.example.test');
    if (url.origin !== 'https://codesentinel.example.test' || !/^\/app(?:\/|$)/.test(url.pathname)
      || /^\/app\/(?:enter|sample)(?:\/|%|$)/i.test(url.pathname) || /%2f|%5c/i.test(url.pathname)) return '/app';
    return url.pathname + url.search + url.hash;
  } catch { return '/app'; }
};

export const authPath = (path: string, destination: string) => destination === '/app' ? path : `${path}${path.includes('?')?'&':'?'}${new URLSearchParams({return: destination})}`;
export const stepPath = (step: string, destination: string) => step === 'done' ? destination : authPath(`/onboarding/${step}`, destination);

function emailIdentity(email: string): string | undefined {
  const match = /^([a-z0-9][a-z0-9._-]{0,39})@example\.test$/i.exec(email.trim());
  return match ? 'email-' + match[1]!.toLowerCase() : undefined;
}

export function demoEmail(email: string) { return Boolean(emailIdentity(email)); }

export function emailAction(email: string, password: string, registration: boolean, remember = false) {
  const id = emailIdentity(email);
  if (!id) return {error:'Use a fictional address ending in @example.test. This demo does not accept other addresses.'};
  if (id === 'email-throttle') return {error:'Too many attempts. Wait before trying again or choose a different demo scenario.'};
  if (password !== demoPassword) return {error:'The email or demonstration password is incorrect.'};
  const existing = id === 'email-returning' ? directory[returning.id] ?? returning
    : id === 'email-incomplete' ? directory[incomplete.id] ?? incomplete : directory[id];
  if (registration) {
    if (existing || ['email-twofactor','email-restricted'].includes(id)) return {error:'An account already uses this demonstration email. Sign in to continue.'};
    publish({challenge:{kind:'verify', account:{id, provider:'email'}}});
    return {next:'verify'};
  }
  if (id === 'email-twofactor') {
    publish({challenge:{kind:'twofa', account:{...returning, id:'twofactor', username:'ellis-2fa'},remember}});
    return {next:'twofa'};
  }
  if (id === 'email-restricted') return {next:authenticate({id, provider:'email', eligibility:'restricted'})};
  if (!existing) return {error:'The email or demonstration password is incorrect.'};
  if (existing.twoFactor) {
    publish({challenge:{kind:'twofa',account:existing,remember}});
    return {next:'twofa'};
  }
  return {next:authenticate(existing,remember)};
}

export function providerAction(provider: Exclude<Provider, 'email'>) {
  const id = 'provider-' + provider;
  const account=directory[id] ?? {id, provider, suggestedName:provider === 'google' ? 'Avery Chen' : 'Robin Vale'};
  if (account.twoFactor) {publish({challenge:{kind:'twofa',account}});return 'twofa';}
  return authenticate(account);
}

export function verifyChallenge(kind: Challenge['kind'], input: string, recovery = false) {
  const challenge = session.challenge;
  if (challenge?.kind !== kind) return undefined;
  if (input.trim() !== (recovery ? 'DEMO-ONLY' : demoCode)) return undefined;
  // Mark the demo account as verified so an interrupted setup can resume after sign-out.
  if (kind === 'verify') remember(challenge.account);
  return authenticate(challenge.account,challenge.remember);
}

export function evaluateEligibility(date: string, now = new Date(), policy = demonstrationPolicy) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return undefined;
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
  const birth = new Date(year, month - 1, day);
  if (birth.getFullYear() !== year || birth.getMonth() !== month - 1 || birth.getDate() !== day || birth > now || year < 1900) return undefined;
  const beforeBirthday = now.getMonth() < month-1 || (now.getMonth() === month-1 && now.getDate() < day);
  const years = now.getFullYear() - year - Number(beforeBirthday);
  return years >= policy.independent ? 'eligible' : years >= policy.guardian ? 'guardian' : 'restricted';
}

export function saveEligibility(eligibility: NonNullable<Account['eligibility']>) {
  if (session.account && onboardingStep(session.account) === 'age') {
    const next = {...session.account, eligibility};
    remember(next);
    publish({...session, account:next});
  }
}

export function saveSetupName(name: string) {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (clean.length < 2 || clean.length > 64 || !/^[-\p{L}\p{M} .’']+$/u.test(clean) || !/\p{L}/u.test(clean)) return false;
  if (!session.account || onboardingStep(session.account) !== 'profile') return false;
  // The interface accepts fictional profile data only. Birth date and credentials never enter storage.
  const next = {...session.account, name:clean};
  remember(next);
  publish({...session, account:next});
  return true;
}

export const normalizeUsername = (value: string) => value.trim().toLowerCase();
export function checkUsername(value: string, identity = session.account?.id) {
  const name = normalizeUsername(value);
  if (name.length < 3 || name.length > 39 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return 'invalid';
  if (reserved.has(name)) return 'reserved';
  if (name === 'check-error') return 'error';
  if (name === 'taken-demo' || name === 'mira-demo' || name === 'ellis-2fa' || (name === returning.username && identity !== returning.id)
    || Object.values(directory).some(account => account.id !== identity && account.username === name)) return 'taken';
  return 'available';
}

export function finishSetup(value: string) {
  if (!session.account || onboardingStep(session.account) !== 'username' || checkUsername(value) !== 'available') return false;
  const account = {...session.account, username:normalizeUsername(value)};
  remember(account);
  authenticate(account,session.remember);
  return true;
}

export function renameDemoAccount(value: string) {
  const identity = session.account;
  if (!identity || onboardingStep(identity) !== 'done' || checkUsername(value) !== 'available') return false;
  const account = {...identity, username:normalizeUsername(value)};
  remember(account);
  publish({...session, account}, sample);
  return true;
}

export function updateDemoIdentity(values: Pick<Account,'name'|'twoFactor'>) {
  const account = session.account;
  if (!account || onboardingStep(account) !== 'done') return;
  const next = {...account, ...values};
  remember(next);
  publish({...session, account:next}, sample);
}
