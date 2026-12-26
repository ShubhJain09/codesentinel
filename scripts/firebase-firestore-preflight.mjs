import { randomUUID } from 'node:crypto';
import { deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { liveConfiguration } from '../server/firebase/live-config.ts';

const id=randomUUID();
const path='codesentinelPreflight/'+id;
let stage='configuration';
const assert=(value)=>{if(!value)throw new Error('Unexpected Firestore response.');};
const readback=async(get,message)=>{
  const found=await get();
  assert(found.exists&&found.get('testMarker')===id&&found.get('version')===2);
  console.log(message);
};

async function main() {
  if(process.argv[2]!=='--confirm-synthetic-firestore')throw new Error('Synthetic write confirmation is required.');
  const config=await liveConfiguration();
  const app=config.app('codesentinel-firestore-probe');
  const db=getFirestore(app);
  const ref=db.doc(path);
  try {
    stage='transactional create';
    await db.runTransaction(async tx=>{
      assert(!(await tx.get(ref)).exists);
      tx.create(ref,{testMarker:id,version:1});
    });
    console.log('Live Firestore transactional create passed.');
    stage='transactional update';
    await db.runTransaction(async tx=>{
      const current=await tx.get(ref);
      assert(current.get('testMarker')===id&&current.get('version')===1);
      tx.update(ref,{version:2});
    });
    await readback(()=>ref.get(),'Live Firestore update and point read passed.');
    stage='fresh client persistence';
    const newApp=config.app('codesentinel-firestore-probe-readback');
    const independent=getFirestore(newApp);
    try {await readback(()=>independent.doc(path).get(),'Independent Firestore client confirmed persisted values.');}
    finally {await independent.terminate();await deleteApp(newApp);}
    stage='transactional query';
    const matched=await db.runTransaction(tx=>tx.get(db.collection('codesentinelPreflight').where('testMarker','==',id).limit(1)),{readOnly:true});
    assert(matched.size===1&&matched.docs[0].id===id);
    console.log('Scoped Firestore query passed.');
  }finally{
    const interrupted=stage;
    stage='verified cleanup';
    try{
      const existing=await ref.get();
      if(existing.exists) {
        await db.runTransaction(async tx=>{
          const current=await tx.get(ref);
          if(current.exists) {
            assert(current.get('testMarker')===id);
            tx.delete(ref);
          }
        });
      }
      assert(!(await ref.get()).exists);
      console.log('Synthetic Firestore document deletion confirmed by point lookup.');
      stage=interrupted;
    }finally{
      await db.terminate();
      await deleteApp(app);
    }
  }
}

main().catch(error=>{
  const code=typeof error.code==='number'?[3,4,5,6,7,8,9,10,13,14,16].includes(error.code)?' (gRPC '+error.code+')':'':'';
  console.error('Firestore probe stopped at '+stage+code+'.');
  process.exitCode=1;
});
