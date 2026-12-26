import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deleteApp } from 'firebase-admin/app';
import { createFirebaseEmulator,firebaseAccountId } from '../server/firebase/identity.ts';
import { createPlatformDirectory } from '../server/firebase/platform.ts';

const [uid,confirmation]=process.argv.slice(2);
if(!firebaseAccountId.test(uid??'')||confirmation!=='--confirm-demo-owner'){
  throw new Error('Pass the verified synthetic Firebase UID and --confirm-demo-owner.');
}
const {app,auth,firestore}=createFirebaseEmulator();
const db=new DatabaseSync(resolve('.local/phase10bf-emulator/synthetic.sqlite'),{readOnly:true});
try{
  const user=db.prepare('SELECT email,disabled,totpSecret FROM users WHERE id=?').get(uid);
  const identity=await auth.getUser(uid);
  if(!user?.email.endsWith('@example.test')||user.email!==identity.email||user.disabled||!user.totpSecret){
    throw new Error('The synthetic CodeSentinel account must match the verified Firebase UID and have MFA enabled.');
  }
  await createPlatformDirectory(auth,firestore).bootstrap(uid);
  console.log('Ready for a fresh sign-in with the explicitly authorized emulator account.');
}finally{
  db.close();
  await firestore.terminate();
  await deleteApp(app);
}
