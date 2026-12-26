import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Secret,TOTP } from 'otpauth';
import { check } from './security.ts';

export function factorKey(value:string|undefined) {
  if(!value)return undefined;
  if(!/^[a-fA-F0-9]{64}$/.test(value))throw new Error('Use a 32-byte hex CS_TOTP_ENCRYPTION_KEY.');
  return Buffer.from(value,'hex');
}
export const newFactorSecret=()=>new Secret({size:20}).base32;
const factor=(secret:string,label='account')=>new TOTP({issuer:'CodeSentinel',label,algorithm:'SHA1',digits:6,period:30,secret:Secret.fromBase32(secret)});
export const enrollmentUri=(secret:string,label:string)=>factor(secret,label).toString();
export function factorCounter(secret:string, token:string, time=Date.now()) {
  if(!/^\d{6}$/.test(token))return null;
  const delta=factor(secret).validate({token,window:1,timestamp:time});
  return delta===null?null:Math.floor(time/30_000)+delta;
}
export function sealFactor(secret:string,key:Buffer,userId:string) {
  const nonce=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(Buffer.from(userId));
  const ciphertext=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
  return [nonce,cipher.getAuthTag(),ciphertext].map(value=>value.toString('base64url')).join('.');
}
export function unsealFactor(sealed:string,key:Buffer|undefined,userId:string) {
  check(key,503,'Authenticator verification is unavailable. Contact the evaluation operator.');
  try {
    const [nonce,tag,blob]=sealed.split('.').map(value=>Buffer.from(value,'base64url'));
    const decipher=createDecipheriv('aes-256-gcm',key,nonce!);
    decipher.setAAD(Buffer.from(userId));
    decipher.setAuthTag(tag!);
    return Buffer.concat([decipher.update(blob!),decipher.final()]).toString('utf8');
  } catch {check(false,503,'Authenticator verification is unavailable. Contact the evaluation operator.');}
}
export const newRecoveryCodes=()=>Array.from({length:10},()=>randomBytes(12).toString('hex').match(/.{6}/g)!.join('-'));
