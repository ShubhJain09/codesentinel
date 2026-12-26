import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { DocumentReference, Firestore, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { type SQLInputValue } from 'node:sqlite';
import type { DB } from '../db.ts';
import { syntheticAccounts } from './identity.ts';

export const tables = [
  'users','sessions','workspaces','memberships','repositories','scans','findings','reviews','working_copies',
  'privileged_audit','checkpoint_versions','oauth_identities','auth_tokens','recovery_codes','account_events',
  'policy_acceptances','studio_executions','email_codes','phone_challenges','phone_requests','github_app_grants',
  'github_app_flows','github_app_repositories','prepush_reviews','prepush_review_scans','prepush_marks',
  'prepush_proposals','prepush_publications','contribution_drafts','contribution_publications',
] as const;
type Table = typeof tables[number];
type Row = Record<string, unknown>;
type Manifest = Record<Table, {count:number; sha256:string}>;
const digest = (bytes:Buffer|string) => createHash('sha256').update(bytes).digest('hex');
const maxPart = 192 * 1024;

function rows(db:DB,table:Table) {
  const info=db.prepare('PRAGMA table_info('+table+')').all();
  const keys=info.filter(column=>Number(column.pk)>0).sort((a,b)=>Number(a.pk)-Number(b.pk)).map(column=>String(column.name));
  if(table==='phone_requests'&&!keys.length){
    const statement=db.prepare('SELECT rowid AS sqliteRowId,* FROM phone_requests ORDER BY rowid');
    statement.setReadBigInts(true);
    return {keys:['sqliteRowId'],records:statement.iterate()};
  }
  if(!keys.length || keys.some(key=>!/^\w+$/u.test(key)))throw new Error('SQLite primary key is unavailable.');
  const statement=db.prepare('SELECT * FROM '+table+' ORDER BY '+keys.map(key=>'"'+key+'"').join(','));
  statement.setReadBigInts(true);
  return {keys, records:statement.iterate()};
}

const encode = (row:Row) => Buffer.from(JSON.stringify(row,(_name,value:unknown)=>
  typeof value==='bigint'?{$integer:value.toString()}:value instanceof Uint8Array?{$bytes:Buffer.from(value).toString('base64')}:value));

function describe(db:DB):Manifest {
  const version=db.prepare('PRAGMA user_version').get()?.user_version;
  const expected=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row=>row.name);
  if(version!==10 || JSON.stringify(expected)!==JSON.stringify([...tables].sort()) ||
      db.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok' || db.prepare('PRAGMA foreign_key_check').all().length) {
    throw new Error('Expected a consistent SQLite v10 database with exactly the mapped tables.');
  }
  const manifest={} as Manifest;
  for(const table of tables){
    const sha=createHash('sha256');
    let count=0;
    for(const row of rows(db,table).records) {
      sha.update(digest(encode(row)));
      count++;
    }
    manifest[table]={count,sha256:sha.digest('hex')};
  }
  return manifest;
}

export function inspectSnapshot(db:DB) {
  db.exec('BEGIN');
  try {return describe(db);}
  finally {db.exec('ROLLBACK');}
}

function runRef(firestore:Firestore,run:string) {
  if(process.env.GCLOUD_PROJECT!=='demo-codesentinel' || !/^127\.0\.0\.1:\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST??'') ||
     !/^[a-z][a-z0-9-]{4,55}$/.test(run))throw new Error('Only named CodeSentinel emulator runs may be managed.');
  return firestore.collection('migrationRuns').doc(run);
}

function dataKey(key:Buffer) {
  if(key.length!==32)throw new Error('Use a dedicated 32-byte snapshot encryption key.');
  return key;
}

async function writeRow(ref:DocumentReference, rank:number, key:Buffer, plain:Buffer) {
  const nonce=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(Buffer.from(ref.path));
  const sealed=Buffer.concat([cipher.update(plain),cipher.final()]);
  const parts=Math.ceil(sealed.byteLength/maxPart);
  await ref.create({rank,parts,nonce,tag:cipher.getAuthTag(),bytes:plain.byteLength,sha256:digest(plain)});
  for(let part=0;part<parts;part++){
    await ref.collection('parts').doc(String(part)).create({bytes:sealed.subarray(part*maxPart,(part+1)*maxPart)});
  }
}

async function readRow(ref:DocumentReference,row:Row,key:Buffer) {
  const count=Number(row.parts);
  if(!Number.isSafeInteger(count)||count<1)throw new Error('The encrypted row has an invalid part count.');
  const parts=await ref.collection('parts').get();
  if(parts.size!==count)throw new Error('The encrypted row is incomplete.');
  const decipher=createDecipheriv('aes-256-gcm',key,row.nonce as Buffer);
  decipher.setAAD(Buffer.from(ref.path));
  decipher.setAuthTag(row.tag as Buffer);
  const record=[];
  for(let index=0;index<count;index++){
    const part=parts.docs.find(doc=>doc.id===String(index));
    if(!part)throw new Error('The encrypted row is missing a part.');
    record.push(decipher.update(part.get('bytes') as Buffer));
  }
  record.push(decipher.final());
  const plain=Buffer.concat(record);
  if(plain.length!==row.bytes||digest(plain)!==row.sha256)throw new Error('The restored row is invalid.');
  return plain;
}

async function compareSnapshot(ref:DocumentReference,manifest:Manifest,key:Buffer,
    consume?:(table:Table,plain:Buffer)=>void) {
  for(const table of tables){
    const expected=manifest[table], hash=createHash('sha256');
    if(!expected)throw new Error('The manifest is incomplete.');
    let rank=0;
    let cursor:QueryDocumentSnapshot|undefined;
    const ordered=ref.collection(table).orderBy('rank').limit(75);
    while(true){
      const page=await (cursor?ordered.startAfter(cursor):ordered).get();
      for(const row of page.docs){
        const doc=row.data() as Row;
        if(doc.rank!==rank++)throw new Error('The migrated order is incomplete.');
        const plain=await readRow(row.ref,doc,key);
        hash.update(digest(plain));
        consume?.(table,plain);
      }
      if(page.size<75)break;
      cursor=page.docs.at(-1);
    }
    if(rank!==expected.count||hash.digest('hex')!==expected.sha256)throw new Error('The '+table+' snapshot does not match.');
  }
}

export async function stageSnapshot(db:DB,firestore:Firestore,run:string,secret:Buffer) {
  const ref=runRef(firestore,run), key=dataKey(secret);
  db.exec('BEGIN');
  try {
    const manifest=describe(db);
    syntheticAccounts(db);
    await ref.create({schema:10,status:'staging',manifest});
    for(const table of tables){
      const {keys,records}=rows(db,table);
      let rank=0;
      for(const row of records){
        const id=digest(encode(Object.fromEntries(keys.map(key=>[key,row[key]]))));
        await writeRow(ref.collection(table).doc(id),rank++,key,encode(row));
      }
    }
    await compareSnapshot(ref,manifest,key);
    await ref.update({status:'validated'});
    return manifest;
  } finally {
    db.exec('ROLLBACK');
  }
}

export async function validateSnapshot(firestore:Firestore,run:string,secret:Buffer) {
  const ref=runRef(firestore,run), doc=await ref.get();
  if(doc.get('status')!=='validated')throw new Error('This staged snapshot is not validated.');
  await compareSnapshot(ref,doc.get('manifest') as Manifest,dataKey(secret));
}

export async function restoreSnapshot(firestore:Firestore,run:string,key:Buffer,db:DB) {
  const ref=runRef(firestore,run), snapshot=await ref.get();
  if(snapshot.get('status')!=='validated')throw new Error('This staged snapshot is not validated.');
  const manifest=snapshot.get('manifest') as Manifest;
  db.exec('BEGIN IMMEDIATE; PRAGMA defer_foreign_keys=ON;');
  try{
    if(Object.values(describe(db)).some(table=>table.count))throw new Error('Restore only into an empty SQLite v10 fixture.');
    const inserts=new Map(tables.map(table=>{
      const columns=db.prepare('PRAGMA table_info('+table+')').all().map(row=>String(row.name));
      if(!columns.length||columns.some(column=>!/^\w+$/u.test(column)))throw new Error('Invalid restore schema.');
      if(table==='phone_requests')columns.unshift('sqliteRowId');
      const fields=columns.map(column=>column==='sqliteRowId'?'rowid':'"'+column+'"').join(',');
      return [table,{columns,query:db.prepare('INSERT INTO '+table+' ('+fields+') VALUES ('+columns.map(()=>'?').join(',')+')')}];
    }));
    await compareSnapshot(ref,manifest,dataKey(key),(table,plain)=>{
      const saved=JSON.parse(plain.toString('utf8'),(_name,value:unknown)=>{
        if(value&&typeof value==='object'&&'$integer' in value)return BigInt(String(value.$integer));
        if(value&&typeof value==='object'&&'$bytes' in value)return Buffer.from(String(value.$bytes),'base64');
        return value;
      }) as Record<string,SQLInputValue>;
      const insert=inserts.get(table)!;
      if(Object.keys(saved).length!==insert.columns.length||insert.columns.some(column=>!Object.hasOwn(saved,column)))throw new Error('A snapshot row does not match the restore schema.');
      insert.query.run(...insert.columns.map(column=>saved[column]!));
    });
    const restored=describe(db);
    if(tables.some(table=>restored[table].count!==manifest[table].count||restored[table].sha256!==manifest[table].sha256))throw new Error('Restored SQLite did not match the migration manifest.');
    db.exec('COMMIT');
  }catch(error){
    db.exec('ROLLBACK');
    throw error;
  }
}

export async function discardSnapshot(firestore:Firestore,run:string) {
  const ref=runRef(firestore,run);
  const doc=await ref.get();
  if(doc.get('schema')!==10)throw new Error('Only a staged v10 migration snapshot can be discarded.');
  await firestore.recursiveDelete(ref);
}
