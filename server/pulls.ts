import { digest } from './db.ts';
import type { Language, PullContext, PullOption } from '../shared/types.ts';

// Complete synthetic head snapshots keep parsing context without reporting matches on unchanged lines.
const samples = [
  {
    id:'profile-summary', repository:'academy/profile-service', number:12, title:'Render a profile summary',
    baseRef:'main', headRef:'profile-summary',
    files:[
      {path:'src/profile.js',language:'javascript',base:'export function render(card, summary) {\n  card.textContent = summary;\n}\n',
        head:'export function render(card, summary) {\n  card.innerHTML = summary;\n}\n',addedLines:[2]},
      {path:'src/config.js',language:'javascript',base:'export const apiKey = process.env.APP_API_KEY;\nexport const region = "local";\n',
        head:'export const apiKey = "SYNTHETIC-FIXTURE-VALUE";\nexport const region = "local";\n',addedLines:[1]},
    ],
  },
  {
    id:'plain-profile',repository:'academy/profile-service',number:13,title:'Render profile text safely',
    baseRef:'main',headRef:'plain-profile',
    files:[
      {path:'src/profile.js',language:'javascript',base:'export function render(card, summary) {\n  card.textContent = "";\n}\n',
        head:'export function render(card, summary) {\n  card.textContent = summary;\n}\n',addedLines:[2]},
    ],
  },
  {
    id:'unsupported-file',repository:'academy/reference',number:3,title:'Add an unsupported asset',
    baseRef:'main',headRef:'binary-asset',
    files:[{path:'docs/architecture.bin',language:null,base:'',head:'synthetic unsupported placeholder',addedLines:[1]}],
  },
] satisfies {id:string;repository:string;number:number;title:string;baseRef:string;headRef:string;
  files:{path:string;language:Language|null;base:string;head:string;addedLines:number[]}[]}[];

function revision(files:(typeof samples)[number]['files'], side:'base'|'head') {
  return 'sha256:'+digest(JSON.stringify(files.map(file=>[file.path,file[side]])));
}
export const pullOptions: PullOption[] = samples.map(({files,...pull})=>({
  ...pull,origin:'sample-pr',baseRevision:revision(files,'base'),headRevision:revision(files,'head'),
  files:files.map(({path,language,addedLines})=>({path,language,additions:addedLines.length})),
}));

export function sampleInput(pullId:unknown, path:unknown) {
  const sample=samples.find(item=>item.id===pullId);
  const option=pullOptions.find(item=>item.id===pullId);
  const file=sample?.files.find(item=>item.path===path);
  if (!option||!file) return null;
  const {files:_,...pull}=option;
  const context: PullContext = {...pull,path:file.path,addedLines:file.addedLines};
  return {source:file.head,language:file.language,context};
}
