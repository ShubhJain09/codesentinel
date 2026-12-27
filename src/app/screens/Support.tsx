import { AlertCircle, ArrowRight, FilePenLine, Shield, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import copy from './legal-copy.json';
import { CONNECTED } from '../../academic/client';
import { policies } from '../../../shared/policy';

const evaluationPolicy = {
  terms:{
    title:'Evaluation Terms',kicker:'Legal',draft:true,meta:[policies.terms,'Effective date pending'],
    s:[
      ['Academic evaluation','CodeSentinel is provided for controlled academic evaluation. Use synthetic data or source you have permission to scan. Keep your evaluation access code and account credentials private.'],
      ['Your account','Use a unique username and protect your sign-in methods. Organization owners manage access to organization workspaces. A date of birth is optional and never required to register.'],
      ['Using scan results','A recorded match requires review. A no-match result covers only the enabled checks and scanned inputs. You decide whether to accept a proposal or make changes.'],
    ],
  },
  privacy:{
    title:'Evaluation Privacy Notice',kicker:'Legal',draft:true,meta:[policies.privacy,'Effective date pending'],
    s:[
      ['Account records','CodeSentinel stores your email, username, display name, session and security events, and policy acknowledgments. Date of birth is optional and is visible in your account settings only.'],
      ['Phone verification','When SMS verification is available, your phone number is used to prove control of the number and complete account setup. It stays private. The app shows only a masked number and the verification status. A new number requires fresh verification.'],
      ['Phone retention','A verified number is kept until it is replaced or the account is removed. Pending verification expires after ten minutes. Used or replaced challenges are cleared and older pending records are pruned during later verification activity.'],
      ['External services','If you select a sign-in provider, it confirms your account identifier and verified email. If email delivery is configured, the email service sends account verification and recovery codes and links. When SMS is enabled, a verification provider receives the phone number and verification request.'],
      ['Source and evidence','The service stores authorized scan inputs and review records within their workspace. Code Detective sends a source excerpt to the configured provider only with separate permission. Use synthetic data for this evaluation.'],
    ],
  },
} as const;


export const supportRoutes=[
  ['docs','Documentation','docs'],['changelog','Changelog','changelog'],
  ['help','Help','help'],['contact','Contact support','contact'],['data-requests','Data requests','data'],
  ['terms','Terms of Service','terms'],['privacy','Privacy Policy','privacy'],['acceptable-use','Acceptable Use','aup'],
  ['security','Security Policy','security'],['cookies','Cookie Policy','cookies'],['ai-usage','AI Usage Policy','ai'],
] as const;
const groups=[
  ['Product',supportRoutes.slice(0,2)],['Support',supportRoutes.slice(2,5)],['Legal · drafts',supportRoutes.slice(5)],
] as const;
const errors=[
  ['403','403 Access denied','You don’t have access to this','This preview has no production permissions. Choose a sample workspace or contact the workspace owner.'],
  ['404','404 Not found','This page doesn’t exist','The link may be out of date, or the resource may belong to a different sample workspace.'],
  ['503','Service unavailable','CodeSentinel is having trouble','The service status preview leaves your local work and review decisions in this browser.'],
  ['offline','Connection lost','Connection lost','This is the offline preview. Return to the sample workspace or retry this view.'],
] as const;
const faq=[
  ['Does “No rule matched” mean my code is secure?','It means the configured rules found no match in the checked lines. Review Coverage in the scan report to see what was evaluated.'],
  ['Can Code Detective change scanner results?','Detective can explain scanner results and prepare a local correction preview. The deterministic report and review decision remain separate.'],
  ['Can I run code in Studio?','Studio supports local editing and simulated output. The production runtime and sandbox are future services.'],
  ['Where are review decisions stored?','Decisions in the sample workspace are stored in this browser.'],
] as const;

const sectionsForDocs = [
  ['Run your first scan','Open Scans, choose New scan and select a bundled pull request. The Highlight browser scanner checks added lines in supported JavaScript, TypeScript and Markdown files.'],
  ['Investigate a finding','Open a finding from the report. Expand its evidence, examine the diff and review the scanner’s rule and coverage.'],
  ['Record a decision','Choose a review status. Accepted risk requires a written rationale. Decisions are recorded separately from scanner results.'],
  ['Preview Detective and Studio','Open the finding in Detective to preview a conversation or draft an advisory correction. Studio supports local editing and simulated test and runtime interfaces.'],
  ['Connect repository access','In Integrations, view the separate identity and GitHub App previews. The sample uses bundled repository data.'],
];

export function Support({route}:{route:string}) {
  const {code}=useParams();
  const current=supportRoutes.find(([value])=>value===route);
  const error=errors.find(([value])=>value===(code??route)) ?? (!current?errors[1]:undefined);
  const isEvaluationPolicy=CONNECTED&&(route==='terms'||route==='privacy');
  const doc=isEvaluationPolicy?evaluationPolicy[route]:current&&copy[current[2]];
  const [topic,setTopic]=useState('Using the sample workspace');
  const [notice,setNotice]=useState('');
  const sections=route==='docs'?sectionsForDocs:doc?.s??[];
  const sectionID=(index:number)=>`document-section-${index+1}`;
  return <div className="cs-core-page cs-account-page cs-support-page">
    <div className="cs-account-grid"><nav aria-label="Legal and support navigation">
      {groups.map(([group,paths])=><div key={group}><p>{group}</p>{paths.map(([to,label])=><Link key={to} to={`/${to}`} aria-current={to===route?'page':undefined}>{label}</Link>)}</div>)}
      <div><p>System pages</p>{errors.map(([value,label])=><Link key={value} to={`/status/${value}`} aria-current={error?.[0]===value?'page':undefined}>{label}</Link>)}</div>
    </nav>
    {error ? <section className="cs-core-panel cs-support-error">
      {error[0]==='offline'?<WifiOff size={28} aria-hidden="true"/>:<AlertCircle size={28} aria-hidden="true"/>}
      <p>{error[0]}</p><h1>{error[2]}</h1><p>{error[3]}</p>
      <div className="cs-report-export"><Link className="cs-button cs-button-primary" to="/app">Back to Overview</Link><Link className="cs-button" to="/help">Get help</Link></div>
    </section> : doc&&<article className="cs-support-document">
      <p className="cs-support-kicker">{doc.kicker}</p><h1>{doc.title}</h1><p className="cs-support-meta">{doc.meta.join(' · ')}</p>
      {'draft' in doc && <div className="cs-support-banner"><FilePenLine size={16} aria-hidden="true"/>{isEvaluationPolicy?'Evaluation draft pending review. No effective date has been approved.':'Draft pending legal review. Effective date and version are placeholders.'}</div>}
      {sections.length>0&&<nav className="cs-support-toc" aria-label="On this page"><p>On this page</p><ol>{sections.map(([heading],i)=><li key={heading}><a href={`#${sectionID(i)}`}>{i+1}. {heading}</a></li>)}</ol></nav>}
      {sections.map(([heading,...paragraphs],i)=><section key={heading} id={sectionID(i)}><h2>{i+1}. {heading}</h2>{paragraphs.map(line=><p key={line}>{line}</p>)}</section>)}
      {route==='docs'&&<div className="cs-report-export"><Link className="cs-button" to="/app/sample?return=%2Fapp%2Fnew-scan">Run a sample scan <ArrowRight size={14} aria-hidden="true"/></Link><Link className="cs-button" to="/app/enter">Open workspace</Link></div>}
      {route==='changelog'&&<div className="cs-integration-list">
        <section className="cs-core-panel"><h2>V2.1 · Frontend preview</h2><p>Updated workspace shell, investigation, account and onboarding, Detective and Studio previews.</p></section>
        <section className="cs-core-panel"><h2>Highlight</h2><p>Deterministic local scanning, redacted evidence and browser-local human decisions.</p></section>
      </div>}
      {route==='help'&&<div className="cs-support-faq">{faq.map(([question,answer])=><details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>}
      {(route==='contact'||route==='help'||route==='data-requests')&&<form className="cs-core-panel cs-account-form" onSubmit={event=>{
        event.preventDefault();setNotice(`Request previewed: ${topic}. This demonstration did not send a message.`);
      }}><h2>Preview a support request</h2><p>Choose a sample topic. This preview does not accept private source or credentials.</p>
        <label>Topic<select value={topic} onChange={event=>setTopic(event.currentTarget.value)}><option>Using the sample workspace</option><option>Account access</option><option>Data request</option><option>Report a product issue</option></select></label>
        <div><button type="submit" className="cs-button cs-button-primary">Preview request</button></div><p role="status">{notice}</p></form>}
      {route==='security'&&<div className="cs-support-banner"><Shield size={16} aria-hidden="true"/>The running sample stores its records locally and does not connect to GitHub.</div>}
    </article>}
    </div>
  </div>;
}
