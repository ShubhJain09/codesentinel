import type { Finding, Scan, StudioPatch, StudioProposal } from './types.ts';

// One catalog-backed edit for an exact finding line. The reviewer owns the decision.
export function plainTextPatch(line: string, finding: Pick<Finding,'ruleId'|'line'>): StudioPatch | undefined {
  if (!['CS-003','codesentinel.javascript.dom-html'].includes(finding.ruleId)
    || !/^\s*[$A-Z_a-z][\w$.]*\.innerHTML\s*=(?!=)/.test(line)
    || line.length>300 || line.includes('[REDACTED]')) return undefined;
  return {line:finding.line,before:line,after:line.replace(/\.innerHTML(?=\s*=)/,'.textContent')};
}

export function boundProposal(source:string, finding:Finding, scan:Scan):StudioProposal|undefined {
  if (scan.state!=='completed'||scan.fileName!==finding.fileName) return undefined;
  const patch=plainTextPatch(source.split('\n')[finding.line-1]??'',finding);
  return patch?{...patch,scanId:scan.id,findingId:finding.id,fileName:scan.fileName,sourceRevision:scan.sha256,
    headRevision:scan.context?.headRevision??null}:undefined;
}

export function sameProposal(value:unknown, expected:StudioProposal):boolean {
  if (!value||typeof value!=='object'||Array.isArray(value)) return false;
  const fields=Object.keys(expected) as (keyof StudioProposal)[];
  const candidate=value as Record<string,unknown>;
  return Object.keys(candidate).length===fields.length
    &&fields.every(field=>Object.hasOwn(candidate,field)&&candidate[field]===expected[field]);
}

export function applyProposal(source:string, proposal:StudioProposal):string|undefined {
  const lines=source.split('\n');
  const index=proposal.line-1;
  if (lines[index]!==proposal.before) return undefined;
  lines[index]=proposal.after;
  return lines.join('\n');
}
