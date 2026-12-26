import {randomInt,randomUUID} from 'node:crypto';
import {parsePhoneNumberFromString,isSupportedCountry,type CountryCode} from 'libphonenumber-js/max';
import {parseValidPhone} from '../shared/phone.ts';
import {check} from './security.ts';

export type SmsVerifier={
  mode:'live'|'test';
  send:(phone:string)=>Promise<string>;
  verify:(phone:string,challenge:string,code:string)=>Promise<'approved'|'invalid'|'expired'>;
};

export function normalizePhone(input:unknown,region:unknown) {
  check(typeof region==='string'&&isSupportedCountry(region),400,'Select a calling country or region.');
  const phone=parseValidPhone(input,region as CountryCode);
  check(phone,400,'Enter a valid phone number for the selected country or region.');
  return phone.number;
}

export const phoneCountry=(phone:string)=>parsePhoneNumberFromString(phone)?.country??null;

export function maskedPhone(phone:string) {
  const parsed=parsePhoneNumberFromString(phone);
  return parsed?('+'+parsed.countryCallingCode+' ••••••'+parsed.nationalNumber.slice(-4)):'';
}

export function smsConfiguration(env:NodeJS.ProcessEnv,transport:typeof fetch=fetch):SmsVerifier|undefined {
  if(env.CS_SMS_LIVE_ENABLED!=='1')return;
  const account=env.CS_TWILIO_ACCOUNT_SID, auth=env.CS_TWILIO_AUTH_TOKEN, service=env.CS_TWILIO_VERIFY_SERVICE_SID;
  if(!account||!/^AC[a-f\d]{32}$/i.test(account)||!auth||!service||!/^VA[a-f\d]{32}$/i.test(service))
    throw new Error('Configure the approved Twilio Verify service and private credentials before enabling SMS.');
  const base='https://verify.twilio.com/v2/Services/'+service;
  async function post(path:string,fields:Record<string,string>) {
    const response=await transport(base+path,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{Authorization:'Basic '+Buffer.from(account+':'+auth).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams(fields)});
    const value=await response.json().catch(()=>undefined) as {sid?:string;to?:string;status?:string;code?:number}|undefined;
    return {status:response.status,value:response.ok?value:undefined,errorCode:response.ok?undefined:value?.code};
  }
  return {
    mode:'live',
    async send(phone) {
      const {status,value,errorCode}=await post('/Verifications',{To:phone,Channel:'sms'});
      check(errorCode!==21608,422,'This number is not eligible for the Twilio trial. Use a number verified on the trial account.');
      check(status!==429&&errorCode!==60203,429,'The SMS provider has limited verification requests. Wait before trying again.');
      if(value?.status!=='pending'||value.to!==phone||!value.sid||!/^VE[a-f\d]{32}$/i.test(value.sid))throw new Error('SMS unavailable.');
      return value.sid;
    },
    async verify(phone,challenge,code) {
      const {status,value}=await post('/VerificationCheck',{VerificationSid:challenge,Code:code});
      if(status===404||value?.status==='expired'||value?.status==='max_attempts_reached')return 'expired';
      if(value?.status==='approved'&&value.to===phone&&value.sid===challenge)return 'approved';
      if(value?.status==='pending'&&value.to===phone)return 'invalid';
      throw new Error('SMS unavailable.');
    },
  };
}

export const syntheticPhone=(phone:string)=>/^\+120255501\d{2}$/.test(phone);
export function syntheticSms(delivery:(code:string)=>void):SmsVerifier {
  const pending=new Map<string,{phone:string;code:string}>();
  return {
    mode:'test',
    async send(phone) {
      check(syntheticPhone(phone),403,'Use a reserved synthetic phone number.');
      const nonce=randomUUID(), code=String(randomInt(1_000_000)).padStart(6,'0');
      pending.set(nonce,{phone,code});
      delivery(code);
      return nonce;
    },
    async verify(phone,challenge,code) {
      const row=pending.get(challenge);
      if(!row||row.phone!==phone||!syntheticPhone(phone))return 'expired';
      if(row.code!==code)return 'invalid';
      pending.delete(challenge);
      return 'approved';
    },
  };
}
