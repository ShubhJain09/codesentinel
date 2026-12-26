import nodemailer from 'nodemailer';

export const accountLinkMinutes={verify:60,reset:20} as const;
export type AccountMailMessage={to:string;name?:string}&(
  {kind:'verify'|'reset';url:string;code?:string}|{kind:'password-changed';origin?:string}
);
export type AccountMail=(message:AccountMailMessage)=>Promise<void>;
const validMailbox=(address:string)=>/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(address);
const escapeHtml=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

export function renderAccountMail(message:AccountMailMessage) {
  const verify=message.kind==='verify', changed=message.kind==='password-changed';
  const label=verify?'Verify email':'Reset password';
  const greeting=message.name?'Hi '+message.name+',':'Hello,';
  const subject=verify?'Verify your CodeSentinel email':changed?'Your CodeSentinel password changed':'Reset your CodeSentinel password';
  const intro=verify?'Confirm this email address to finish setting up your CodeSentinel account.'
    :changed?'A password change was completed for your CodeSentinel account.'
    :'Use the code or the button below to choose a new password for your CodeSentinel account.';
  const code='code' in message&&message.code&&/^\d{6}$/.test(message.code)?message.code:'';
  const link='url' in message?message.url:'';
  const origin=link?new URL(link).origin:changed?message.origin:undefined;
  const detail=changed?'If you did not make this change, open CodeSentinel and use Forgot password to secure your account. Also, review your active sessions under Account security.'
    :`This ${code?'code and link expire':'link expires'} in ${accountLinkMinutes[message.kind]} minutes and can be used once. If you did not request this, you can ignore this email.`;
  const callout=code?`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:23px 0 0;border-radius:10px" bgcolor="#e7f2ff">
    <tr><td style="padding:17px 24px;color:#111a2a">
      <div style="font-size:11px;font-weight:bold;letter-spacing:2.4px;text-transform:uppercase;margin-bottom:8px">${verify?'Your verification code':'Your reset code'}</div>
      <div style="font-size:29px;font-size:clamp(25px,7vw,36px);font-weight:bold;letter-spacing:.23em;line-height:1.22;white-space:nowrap">${code}</div>
    </td></tr></table>`:changed?`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;border-radius:10px" bgcolor="#e7f2ff">
    <tr><td style="padding:16px 19px;color:#0b1627;font-size:15px;font-weight:bold"><span aria-hidden="true" style="display:inline-block;margin-right:10px;color:#fff;background:#2584d8;border-radius:50%;text-align:center;width:28px;line-height:28px">✓</span>Your password has been updated.</td></tr></table>`:'';
  const action=link?`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 18px">
    <tr><td bgcolor="#0758dc" style="border-radius:6px;text-align:center">
      <a href="${escapeHtml(link)}" style="display:inline-block;min-width:132px;padding:12px 21px;color:#fff;text-decoration:none;font-size:15px;font-weight:bold">${label}</a>
    </td></tr></table>`:'';
  const secondary=changed&&origin?`If you did not make this change, open CodeSentinel and use <a style="color:#064fbe" href="${escapeHtml(origin)}/auth/forgot">Forgot password</a> to secure your account. Also, review your active sessions under <a style="color:#064fbe" href="${escapeHtml(origin)}/app/settings#account-security">Account security</a>.`:detail;
  const help=origin?` <a style="color:#064fbe" href="${escapeHtml(origin)}/help">Open CodeSentinel Help</a>.`:'';
  const html=`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;background:#f3f6fb;color:#101827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f3f6fb"><tr><td align="center" style="padding:24px 10px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:550px;border:1px solid #e0e7f0;border-radius:14px;color:#101827;font-family:Arial,Helvetica,sans-serif">
    <tr><td style="padding:23px 25px 0">
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin-bottom:19px">
        <tr><td aria-hidden="true" style="width:37px">
          <div style="width:18px;height:5px;background:#377cc3;border-radius:3px;font-size:0;line-height:0">&nbsp;</div>
          <div style="width:12px;height:5px;margin-top:3px;background:#82d6f1;border-radius:3px;font-size:0;line-height:0">&nbsp;</div>
          <div style="width:15px;height:5px;margin-top:3px;background:#9ba8b9;border-radius:3px;font-size:0;line-height:0">&nbsp;</div>
        </td><td style="font-size:21px;font-weight:bold;letter-spacing:-.6px">CodeSentinel</td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 25px">
      <div style="border-top:1px solid #dce5ef;padding-top:23px">
        <p style="margin:0 0 13px;color:#202e43;font-size:15px">${escapeHtml(greeting)}</p>
        <h1 style="margin:0 0 12px;font-size:24px;line-height:1.22;letter-spacing:-.4px">${subject}</h1>
        <p style="margin:0;font-size:15px;line-height:1.55;color:#202e43">${intro}</p>
        ${callout}${action}
        <p style="margin:17px 0 26px;font-size:13px;line-height:1.6;color:#34435b">${secondary}</p>
      </div>
    </td></tr>
    <tr><td style="padding:0 25px 24px">
      <div style="border-top:1px solid #dce5ef;padding-top:15px;color:#40516a;font-size:12px;line-height:1.55">
        <b style="color:#182337">Need help?</b>${help}<p style="margin:7px 0 0">CodeSentinel &nbsp;·&nbsp; Account security</p>
      </div>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
  return {subject,html,text:[greeting,subject,intro,...(code?[(verify?'Verification code: ':'Reset code: ')+code]:[]),
    ...(link?[label+': '+link]:[]),detail,...(origin?['Help: '+origin+'/help']:[]),'CodeSentinel · Account security'].join('\n\n')};
}

export function mailConfiguration(env:NodeJS.ProcessEnv,transport:typeof fetch=fetch):AccountMail|undefined {
  const user=env.CS_SMTP_USER?.trim(), password=env.CS_SMTP_APP_PASSWORD?.replace(/\s/gu,'');
  if(user||password) {
    if(!user||!validMailbox(user)||!password||!/^[a-z0-9]{16}$/i.test(password))throw new Error('Configure a Gmail SMTP address and a 16-character App Password together.');
    const smtp=nodemailer.createTransport({
      host:'smtp.gmail.com',port:587,secure:false,requireTLS:true,
      tls:{servername:'smtp.gmail.com',minVersion:'TLSv1.2',rejectUnauthorized:true},
      auth:{user,pass:password},logger:false,debug:false,
      connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000,
      disableFileAccess:true,disableUrlAccess:true,
    });
    return async message=>{
      if(!validMailbox(message.to))throw new Error('Invalid transactional mail recipient.');
      const result=await smtp.sendMail({
        ...renderAccountMail(message),from:{name:'CodeSentinel',address:user},
        to:{name:'',address:message.to},envelope:{from:user,to:[message.to]},signal:AbortSignal.timeout(12000),
      });
      if(result.accepted.length!==1||result.rejected.length)throw new Error('Account mail delivery failed.');
    };
  }
  const key=env.RESEND_API_KEY?.trim(), from=env.CS_MAIL_FROM?.trim();
  if(!key||!from)return undefined;
  return async message=>{
    if(!validMailbox(message.to))throw new Error('Invalid transactional mail recipient.');
    const response=await transport('https://api.resend.com/emails',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({from,to:[message.to],...renderAccountMail(message)}),
    });
    await response.body?.cancel().catch(()=>{});
    if(!response.ok)throw new Error('Account mail delivery failed.');
  };
}
