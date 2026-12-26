export type ChangeKind='added'|'modified'|'renamed'|'deleted';
export type ChangeFile={path:string;oldPath:string|null;before:string|null;after:string|null};
export type ChangeSet={
  version:1;source:'git'|'patch';repository:string|null;branch:string|null;baseRef:string|null;base:string|null;head:string|null;
  mode:'staged'|'worktree'|'patch';staged:string[];unstaged:string[];files:ChangeFile[];
};
export type DiffLine={text:string;newline:boolean};
export type ChangeRow={left:DiffLine|null;right:DiffLine|null;type:'context'|'addition'|'deletion';leftLine:number|null;rightLine:number|null};

export const changeLimits={files:16,sourceBytes:32*1024,bytes:120*1024,lines:800};
export const gitRevision=/^[a-f0-9]{40}$/;
export const githubName=/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/;
export const safeBranch=(name:string)=>name.length<=180&&/^[\w-][\w./-]*$/.test(name)&&
  !name.includes('..')&&name.split('/').every(part=>part&&!part.startsWith('.')&&!part.endsWith('.')&&!part.endsWith('.lock'));

export function safeChangePath(path:string) {
  return path.length>0&&path.length<=240&&path.split('/').every(part=>part&&part===part.trim()&&part!=='.'&&part!=='..'
    &&/^[-A-Za-z0-9_. ]{1,100}$/.test(part)&&!/^(\.git|\.local|\.ssh|\.env(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|id_(rsa|dsa|ed25519|ecdsa)|credentials(?:\..*)?|secrets?(?:\..*)?)$/i.test(part)
    &&!/\.(?:pem|key|p12|pfx|sqlite3?|db)(?:-(?:wal|shm))?$/i.test(part));
}
export const changeKind=(file:ChangeFile):ChangeKind=>file.oldPath?'renamed':file.before===null?'added':file.after===null?'deleted':'modified';

export function textLines(source:string|null):DiffLine[] {
  if(!source)return [];
  const lines=source.split('\n');
  if(lines.at(-1)==='')lines.pop();
  return lines.map((text,i)=>({text,newline:i<lines.length-1||source.endsWith('\n')}));
}
export const joinLines=(lines:DiffLine[])=>lines.map(line=>line.text+(line.newline?'\n':'')).join('');
const equal=(a:DiffLine,b:DiffLine)=>a.text===b.text&&a.newline===b.newline;

export function changeRows(before:string|null,after:string|null):ChangeRow[] {
  const left=textLines(before),right=textLines(after),width=right.length+1;
  const table=new Uint16Array((left.length+1)*width);
  for(let i=left.length-1;i>=0;i--)for(let j=right.length-1;j>=0;j--){
    table[i*width+j]=equal(left[i]!,right[j]!)?table[(i+1)*width+j+1]!+1:
      Math.max(table[(i+1)*width+j]!,table[i*width+j+1]!);
  }
  const rows:ChangeRow[]=[];
  let i=0,j=0;
  while(i<left.length||j<right.length){
    if(i<left.length&&j<right.length&&equal(left[i]!,right[j]!)){
      rows.push({left:left[i]!,right:right[j]!,type:'context',leftLine:++i,rightLine:++j});
    }else if(j<right.length&&(i===left.length||table[i*width+j+1]!>table[(i+1)*width+j]!)){
      rows.push({left:null,right:right[j]!,type:'addition',leftLine:null,rightLine:++j});
    }else{
      rows.push({left:left[i]!,right:null,type:'deletion',leftLine:++i,rightLine:null});
    }
  }
  return rows;
}

export function unifiedChange(file:ChangeFile) {
  const left=file.oldPath??file.path;
  // Quoting the complete Git path lets Git distinguish spaces in a filename.
  const name=(prefix:string,path:string)=>path.includes(' ')?'"'+prefix+path+'"':prefix+path;
  const lines=['diff --git '+name('a/',left)+' '+name('b/',file.path)];
  if(file.before===null)lines.push('new file mode 100644');
  if(file.after===null)lines.push('deleted file mode 100644');
  if(file.oldPath)lines.push('rename from '+file.oldPath,'rename to '+file.path);
  if(file.before===null&&file.after==='')lines.push('index 0000000..e69de29');
  if(file.after===null&&file.before==='')lines.push('index e69de29..0000000');
  if(file.before===file.after||file.before===null&&file.after===''||file.after===null&&file.before==='')return lines.join('\n')+'\n';
  const oldCount=textLines(file.before).length,newCount=textLines(file.after).length;
  lines.push('--- '+(file.before===null?'/dev/null':name('a/',left)),
    '+++ '+(file.after===null?'/dev/null':name('b/',file.path)),
    '@@ -'+(oldCount?1:0)+','+oldCount+' +'+(newCount?1:0)+','+newCount+' @@');
  for(const row of changeRows(file.before,file.after)){
    const line=(row.right??row.left)!;
    lines.push((row.type==='context'?' ':row.type==='addition'?'+':'-')+line.text);
    if(!line.newline)lines.push('\\ No newline at end of file');
  }
  return lines.join('\n')+'\n';
}

export type ReviewValidation={profile:string;state:string;outcome:string|null;findingsCount:number;scanId:string;exact:boolean;
  runs:{action:string;status:string;exitCode:number|null;durationMs:number|null}[]};
export type ReviewFile=ChangeFile&{hash:string|null;sourceChanged:boolean;checkpoint:number;scanId:string|null;
  validation:ReviewValidation|null;reviewed:boolean};
export type ReviewPreview={id:string;repository:string|null;branch:string|null;base:string|null;mode:ChangeSet['mode'];files:number;createdAt:string};
export type PrePushReview={id:string;input:ChangeSet;createdAt:string;files:ReviewFile[];publications:CommitPreview[]};
export type CommitState='prepared'|'superseded'|'publishing'|'published'|'rejected'|'partial'|'uncertain';
export type CommitPreview={id:string;digest:string;state:CommitState;repository:string;branch:string;baseBranch:string;expectedHead:string;
  createBranch:boolean;title:string;description:string;files:ChangeFile[];validation:Record<string,ReviewValidation|null>;canPublish:boolean;
  result?:{commit?:string;url?:string;message:string;branchCreated:boolean}};
export type ReviewEdit={id:string;reviewId:string;scanId:string;version:number;source:string};
