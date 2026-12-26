import { promoteSnapshot } from '../server/firebase/promotion.ts';
import { readFile, lstat,realpath,open } from 'node:fs/promises';
import { dirname,resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../server/db.ts';
import { deleteApp } from 'firebase-admin/app';
import { createFirebaseEmulator,importSyntheticAccounts } from '../server/firebase/identity.ts';
import { discardSnapshot,inspectSnapshot,restoreSnapshot,stageSnapshot,validateSnapshot } from '../server/firebase/snapshot.ts';

const [action,...args]=process.argv.slice(2);
const valid=['dry-run','stage','verify','restore','rollback','import-test-identities','promote'];
if(!valid.includes(action))throw new Error('Use dry-run, stage, verify, restore, promote, rollback or import-test-identities.');
async function snapshotKey(path) {
  const info=await lstat(path);
  if(!info.isFile()||info.uid!==process.getuid?.()||(info.mode&0o077))throw new Error('Use an owner-only private snapshot key file.');
  const hex=(await readFile(path,'utf8')).trim();
  if(!/^[a-f\d]{64}$/i.test(hex))throw new Error('Use a randomly generated 32-byte hexadecimal snapshot key.');
  return Buffer.from(hex,'hex');
}
async function source(path,synthetic) {
  const actual=await realpath(resolve(path));
  const fixtures=resolve('.local/phase10bf-emulator')+'/';
  if(synthetic&&!actual.startsWith(fixtures))throw new Error('Use a synthetic database in the private emulator directory.');
  const db=new DatabaseSync(actual,{readOnly:true});
  db.exec('PRAGMA query_only=ON');
  return db;
}
const summary = manifest=>Object.fromEntries(Object.entries(manifest).map(([name,result])=>[name,result.count]));
if(action==='dry-run'){
  const db=await source(args[0],false);
  try { console.log(JSON.stringify(summary(inspectSnapshot(db)),null,2)); }
  finally {db.close();}
}else{
  const {app,auth,firestore}=createFirebaseEmulator();
  try {
    if(action==='stage'||action==='import-test-identities'){
      const db=await source(args[0],true);
      try {
        if(action==='stage')console.log(JSON.stringify(summary(await stageSnapshot(db,firestore,args[1],await snapshotKey(args[2]))),null,2));
        else console.log('Imported synthetic Firebase identities: '+await importSyntheticAccounts(auth,db));
      }finally{db.close();}
    }
    if(action==='verify'){
      await validateSnapshot(firestore,args[0],await snapshotKey(args[1]));
      console.log('All staged tables matched their saved manifest.');
    }
    if(action==='restore'){
      const path=resolve(args[2]);
      const allowed=await realpath(resolve('.local/phase10bf-emulator'));
      if(await realpath(dirname(path))!==allowed)throw new Error('Restore only into the private emulator directory.');
      await (await open(path,'wx',0o600)).close();
      const db=openDatabase(path);
      try {
        await restoreSnapshot(firestore,args[0],await snapshotKey(args[1]),db);
        console.log('Restored and verified a new SQLite fixture.');
      }finally{db.close();}
    }
    if(action==='promote'){
      if(args[3]!=='--confirm-synthetic-promotion')throw new Error('Confirm promotion into a new isolated emulator namespace.');
      const result=await promoteSnapshot(firestore,args[0],await snapshotKey(args[1]),args[2]);
      console.log(JSON.stringify(result,null,2));
    }
    if(action==='rollback'){
      if(args[1]!=='--confirm-demo-discard')throw new Error('Confirm removal of only the named emulator snapshot.');
      await discardSnapshot(firestore,args[0]);
      console.log('Removed the isolated snapshot. SQLite was preserved.');
    }
  }finally{
    await firestore.terminate();
    await deleteApp(app);
  }
}
