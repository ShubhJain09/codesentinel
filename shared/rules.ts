import type { Finding, Language } from './types.ts';

type Rule = {
  name: string;
  severity: Finding['severity'];
  languages: readonly Language[];
  cwe: string;
  logic: string;
  impact: string;
  guidance: string;
  limits: string;
  positive: string;
  safe: string;
};

const js = ['javascript','typescript'] as const;
const python = ['python'] as const;

export const ruleSetVersion = 'academic-2.0.0';
export const ruleCatalog: Readonly<Record<string,Rule>> = {
  'CS-001': {
    name:'Hardcoded secret-like assignment', severity:'high', languages:[...js,...python], cwe:'CWE-798',
    logic:'A credential-like identifier is assigned a quoted string of at least eight characters. Common placeholder values are excluded.',
    impact:'A committed credential could grant unauthorized access if the value is real and still valid.',
    guidance:'Read credentials from an approved secret store or environment variable. Revoke and rotate any exposed live value.',
    limits:'A name and literal match is heuristic. Encoded, split, interpolated and differently named values may be missed. Finding evidence for this rule is always masked.',
    positive:'const apiKey = "SYNTHETIC-FIXTURE-VALUE";', safe:'const apiKey = process.env.APP_API_KEY;',
  },
  'CS-002': {
    name:'Dynamic JavaScript evaluation', severity:'high', languages:js, cwe:'CWE-95',
    logic:'Matches direct eval calls with a nonliteral argument.',
    impact:'A caller that can control the argument could cause unintended code execution.',
    guidance:'Map supported operations to explicit functions or parse a constrained data format.',
    limits:'No taint or reachability analysis. Aliases, indirect calls and other evaluators are outside this rule.',
    positive:'const result = eval(expression);', safe:'const result = JSON.parse(data);',
  },
  'CS-003': {
    name:'Unsafe HTML insertion', severity:'medium', languages:js, cwe:'CWE-79',
    logic:'Matches assignments to innerHTML when the right-hand side is not a string literal.',
    impact:'Untrusted markup could run active content in the viewer’s context. Medium priority reflects the absence of taint evidence.',
    guidance:'Use textContent for plain text. Where HTML is required, use a reviewed sanitizer and confirm the trust boundary.',
    limits:'This rule does not prove whether an expression is sanitized or untrusted. Other DOM sinks are outside this connected rule.',
    positive:'card.innerHTML = summary;', safe:'card.textContent = summary;',
  },
  'CS-004': {
    name:'Concatenated SQL query', severity:'high', languages:js, cwe:'CWE-89',
    logic:'Matches a direct .query call where a SQL-like string literal is concatenated with a nonliteral operand.',
    impact:'Unsafely interpolated values could alter what the database executes.',
    guidance:'Use the database driver’s parameter placeholders and pass values separately.',
    limits:'Only direct calls and documented SQL prefixes are checked. Aliases, preassembled queries, templates and other drivers are outside this rule.',
    positive:'db.query("SELECT name FROM records WHERE id = " + recordId);',
    safe:'db.query("SELECT name FROM records WHERE id = $1", [recordId]);',
  },
  'CS-005': {
    name:'Process-wide TLS verification disabled', severity:'critical', languages:js, cwe:'CWE-295',
    logic:'Matches direct assignment of the string "0" to process.env.NODE_TLS_REJECT_UNAUTHORIZED.',
    impact:'If executed in a Node process doing TLS, the setting can disable peer verification across the process. Critical is the review priority for that potential blast radius.',
    guidance:'Remove the override. Use a trusted certificate chain and configure any approved CA explicitly.',
    limits:'This specific Node setting is covered. Shell scripts, bracket notation, YAML, other TLS options and runtime reachability are outside this rule.',
    positive:'process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";',
    safe:'process.env.NODE_TLS_REJECT_UNAUTHORIZED = "1";',
  },
  'codesentinel.python.dynamic-eval': {
    name:'Dynamic Python evaluation', severity:'high', languages:python, cwe:'CWE-95',
    logic:'Matches direct Python eval calls.',
    impact:'Interpreting user-controlled Python expressions may execute unintended code.',
    guidance:'Replace evaluation with an explicit operation map or a data parser appropriate to the accepted input.',
    limits:'Direct syntax only. A match includes calls whose input might be trusted.',
    positive:'value = eval(expression)', safe:'value = json.loads(payload)',
  },
  'codesentinel.python.shell-true': {
    name:'Shell interpretation enabled', severity:'high', languages:python, cwe:'CWE-78',
    logic:'Matches subprocess.run or subprocess.Popen with shell=True.',
    impact:'Shell metacharacters may be interpreted when arguments come from an untrusted source.',
    guidance:'Pass a fixed executable and validated arguments as a list without shell interpretation.',
    limits:'Direct calls only. Does not establish argument provenance or resolve wrappers.',
    positive:'subprocess.run(command, shell=True)', safe:'subprocess.run(["echo", label], shell=False)',
  },
  'codesentinel.python.insecure-pickle': {
    name:'Unsafe Python deserialization', severity:'medium', languages:python, cwe:'CWE-502',
    logic:'Matches direct pickle.loads calls.',
    impact:'Deserialization of an untrusted object stream can execute code. Medium priority signals an unverified trust boundary.',
    guidance:'Use JSON or another data-only encoding for untrusted input and validate the resulting structure.',
    limits:'Direct syntax only. Does not identify whether a serialized value is trusted.',
    positive:'value = pickle.loads(blob)', safe:'value = json.loads(payload)',
  },
};

const legacyIds: Record<string,string> = {
  'codesentinel.javascript.dynamic-eval':'CS-002',
  'codesentinel.javascript.dom-html':'CS-003',
};
export function lookupRule(id:string) {
  const key=legacyIds[id]??id;
  return Object.hasOwn(ruleCatalog,key)?ruleCatalog[key]:undefined;
}
export function fileTypeLabel(language: Language) {
  return language==='python'?'.py':language==='javascript'?'.js':'.ts';
}
