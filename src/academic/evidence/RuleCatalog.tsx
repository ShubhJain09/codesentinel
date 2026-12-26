import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ScanNav } from '../../app/screens/ScanWorkspace';
import { Syntax } from '../../app/workspace/Evidence';
import { SeverityBars } from '../../app/workspace/foundation';
import { EmptyState, KeyValue, SearchField, SelectField } from '../../app/workspace/ui';
import { fileTypeLabel, lookupRule, ruleCatalog, ruleSetVersion } from '../../../shared/rules';
import { severityLabels } from './security-presentation';

const entries=Object.entries(ruleCatalog);
const languageOptions=[
  {value:'javascript',label:'JavaScript'},{value:'typescript',label:'TypeScript'},{value:'python',label:'Python'},
];
const severities=Object.entries(severityLabels).filter(([value])=>entries.some(([,rule])=>rule.severity===value))
  .map(([value,label])=>({value,label}));

function showRule(heading:HTMLHeadingElement|null) {
  heading?.scrollIntoView({block:'nearest'});
  heading?.focus({preventScroll:true});
}

export function AcademicRuleReference() {
  const [query,setQuery]=useSearchParams();
  const title=useRef<HTMLHeadingElement>(null);
  const requested=query.get('rule');
  const search=query.get('q')??'';
  const language=query.get('language')??'';
  const severity=query.get('severity')??'';
  const visible=entries.filter(([id,rule])=>
    (!language||rule.languages.some(item=>item===language))&&(!severity||severity===rule.severity)&&
    [id,rule.name,rule.cwe,rule.logic].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const direct=requested?lookupRule(requested):undefined;
  const selected=visible.find(([,rule])=>rule===direct)??visible[0];
  const selectedId=selected?.[0];
  const focusSelection=useRef(false);
  useEffect(()=>{
    if(focusSelection.current){showRule(title.current);focusSelection.current=false;}
  },[selectedId]);
  function href(id:string) {
    const next=new URLSearchParams(query);
    next.set('rule',id);
    return '?'+next;
  }
  function filter(key:string,value:string) {
    const next=new URLSearchParams(query);
    if(value)next.set(key,value);else next.delete(key);
    setQuery(next,{replace:true});
  }
  return <div className="cs-core-page cs-account-page cs-management ws-rules-page">
    <ScanNav/>
    <header className="cs-core-heading cs-management-heading">
      <div><h1>Security rules</h1><p>{entries.length} Semgrep rules across Python, JavaScript and TypeScript.</p></div>
      <span className="cs-core-tag cs-scope-tag">{ruleSetVersion}</span>
    </header>
    <div className="cs-rule-catalog">
      <aside className="cs-rule-list">
        <div className="cs-rule-filters">
          <SearchField label="Search rules" placeholder="Rule name, ID or CWE…" value={search} onChange={value=>filter('q',value)}/>
          <SelectField label="Language" value={language} options={languageOptions} allLabel="All languages" onChange={value=>filter('language',value)}/>
          <SelectField label="Severity" value={severity} options={severities} allLabel="All severities" onChange={value=>filter('severity',value)}/>
        </div>
        <nav aria-label="Rule catalog">{visible.map(([id,rule])=><Link key={id} to={href(id)} aria-current={id===selectedId?'page':undefined}
          onClick={event=>{
            if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
            if(id===selectedId)showRule(title.current);else focusSelection.current=true;
          }}>
          <SeverityBars severity={rule.severity}/><span className="cs-rule-name">{rule.name}<code>{id}</code></span>
        </Link>)}</nav>
      </aside>
      {selected?<article className="ws-detail" aria-labelledby="cs-selected-rule">
        <header className="ws-detail-head">
          <p className="ws-mono ws-muted">{selected[0]}</p>
          <h2 id="cs-selected-rule" ref={title} tabIndex={-1}>{selected[1].name}</h2>
          <div className="ws-chip-row">
            <span className="cs-rule-severity"><SeverityBars severity={selected[1].severity} label/></span>
            <span className="ws-chip ws-mono">{selected[1].cwe}</span>
          </div>
        </header>
        <KeyValue className="ws-kv-plain ws-detail-facts" items={[
          {label:'Engine',value:'Semgrep'},
          {label:'Supported files',value:selected[1].languages.map(fileTypeLabel).join(', ')},
          ...(selected[0]==='CS-001'?[{label:'Evidence',value:'Matched values are masked'}]:[]),
        ]}/>
        <section className="ws-detail-section"><h3>What it matches</h3><p>{selected[1].logic}</p></section>
        <section className="ws-detail-section"><h3>Potential impact</h3><p>{selected[1].impact}</p></section>
        <section className="ws-detail-section"><h3>Remediation</h3><p>{selected[1].guidance}</p></section>
        <section className="ws-detail-section"><h3>Known limitations</h3><p>{selected[1].limits}</p></section>
        <section className="ws-detail-section"><h3>Synthetic examples</h3>
          <div className="cs-rule-examples">
            {([[selected[1].positive,'Match'],[selected[1].safe,'Safer or nonmatching example']] as const).map(([code,label])=>
              <div key={label}><p>{label}</p><pre className="cs-academic-code" role="region" tabIndex={0} aria-label={label}>
                <code><Syntax text={code}/></code></pre></div>)}
          </div>
        </section>
        <p className="ws-muted">Coverage is limited to these patterns. A scan with no matches does not establish that source code is secure.</p>
      </article>:<EmptyState compact title="No rules match." action={<button className="cs-button" onClick={()=>setQuery({})}>Clear filters</button>}/>}
    </div>
  </div>;
}
