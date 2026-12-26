import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
export const passwordScrypt = {N:32_768,r:8,p:3,keyLength:64,maxmem:64*1024*1024} as const;
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, passwordScrypt.keyLength, passwordScrypt, (error, key) =>
      error ? reject(error) : resolve(key));
  });
}
const dummy = '0'.repeat(32) + ':' + '0'.repeat(128);
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export function check(condition: unknown, status: number, message: string): asserts condition {
  if (!condition) throw new HttpError(status, message);
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await derive(password, salt)).toString('hex');
}

export async function verifyPassword(password: string, record = dummy) {
  const [salt, key] = (record||dummy).split(':');
  const actual = await derive(password, salt!);
  const expected = Buffer.from(key!, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected) && !!record;
}

const cookieScope = new AsyncLocalStorage<string>();
export function withCookieScope<T>(scope:string, handle:()=>T):T {
  return cookieScope.run(scope,handle);
}

export function cookieName(name:string) {
  return name+(cookieScope.getStore()??'');
}

export function readScopedCookie(request:IncomingMessage,name:string) {
  const prefix=cookieName(name)+'=';
  return request.headers.cookie?.split(';').map(value=>value.trim())
    .find(value=>value.startsWith(prefix))?.slice(prefix.length);
}

export function requestSession(request: IncomingMessage) {
  return readScopedCookie(request,'cs_academic_session');
}

export function cookie(value: string, secure: boolean, age = 12 * 3600) {
  return cookieName('cs_academic_session') + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + (secure ? '; Secure' : '');
}

export async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  check(request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() === 'application/json', 415, 'Send a JSON request.');
  const limit = 205 * 1024;
  check(!Number(request.headers['content-length']) || Number(request.headers['content-length']) <= limit, 413, 'Request is too large.');
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const part of request.iterator({destroyOnReturn:false})) {
    const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
    length += chunk.length;
    check(length <= limit, 413, 'Request is too large.');
    chunks.push(chunk);
  }
  let result: unknown;
  try { result = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'Request JSON could not be read.'); }
  check(result && typeof result === 'object' && !Array.isArray(result), 400, 'Provide a JSON object.');
  return result as Record<string, unknown>;
}

export function field(value: unknown, label: string, min: number, max: number) {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  check(cleaned.length >= min && cleaned.length <= max && !/[\x00-\x1f\x7f]/.test(cleaned), 400, 'Enter a valid ' + label + '.');
  return cleaned;
}

export function normalizedUsername(value: unknown) {
  const username = field(value, 'username', 3, 39).toLowerCase();
  check(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(username) && !['admin', 'owner', 'codesentinel', 'sample', 'support'].includes(username),
    400, 'Use 3–39 letters or numbers, with single hyphens between them. Reserved names are unavailable.');
  return username;
}

export function normalizedEmail(value: unknown) {
  const email = field(value, 'email address', 3, 120).toLowerCase();
  check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 400, 'Enter a valid email address.');
  return email;
}

export function validPassword(value: unknown, minimum = 12) {
  check(typeof value === 'string' && value.length >= minimum && Buffer.byteLength(value) <= 128, 400,
    'Use a password between ' + minimum + ' and 128 bytes.');
  return value;
}

export function limiter() {
  const entries = new Map<string, { count: number; deadline: number }>();
  return (key: string, maximum: number, windowMs: number) => {
    const now = Date.now();
    const current = entries.get(key);
    if (!current || current.deadline <= now) {
      if (entries.size >= 2048) {
        for (const [entry, item] of entries) if (item.deadline <= now) entries.delete(entry);
        check(entries.size < 2048, 429, 'The service is busy. Try again shortly.');
      }
      entries.set(key, { count: 1, deadline: now + windowMs });
    } else {
      check(current.count < maximum, 429, 'Too many attempts. Try again shortly.');
      current.count++;
    }
  };
}
