import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { test } from 'node:test';
import { digest, issueSession, openDatabase } from '../db.ts';
import { cookie, requestSession, withCookieScope } from '../security.ts';
import { connectedFirebaseSessions } from './connected-sessions.ts';
import { applicationIdForFirebase } from './identity.ts';

test('loopback candidates select independent session cookies', async () => {
  const request = {headers:{cookie:'cs_academic_session=legacy; cs_academic_session_firebase=cloud'}} as IncomingMessage;
  assert.equal(requestSession(request),'legacy');
  await withCookieScope('_firebase',async()=>{
    await Promise.resolve();
    assert.equal(requestSession(request),'cloud');
    assert.match(cookie('cloud',false),/^cs_academic_session_firebase=/);
  });
  assert.equal(requestSession(request),'legacy');
});

test('Firebase bindings fail closed after cloud revocation or concurrent local sign-out', async () => {
  const db=openDatabase(':memory:');
  try {
    const identity={uid:'synthetic-provider-uid',email:'test@example.test',projectId:'test-project',
      provider:'google.com',subjects:['synthetic-subject'],emailVerified:true,authTime:1000};
    const actor=applicationIdForFirebase(identity.uid,identity.projectId);
    db.prepare('INSERT INTO users (id,email,username,name,password,acceptedAt) VALUES (?,?,?,?,?,?)')
      .run(actor,identity.email,'synthetic-reviewer','Synthetic Reviewer','','');
    let allowed=true;
    let ended:string|undefined;
    const connected=connectedFirebaseSessions(db,async()=>{
      if(ended)db.prepare('DELETE FROM sessions WHERE token=?').run(ended);
      return allowed;
    });
    const unbound=issueSession(db,actor);
    assert.equal(await connected.valid(digest(unbound),actor),false);
    const first=issueSession(db,actor);
    connected.bind(first,actor,identity);
    assert.equal(await connected.valid(digest(first),'another-actor'),false);
    assert.equal(await connected.valid(digest(first),actor),true);
    allowed=false;
    assert.equal(await connected.valid(digest(first),actor),false);
    assert.equal(db.prepare('SELECT 1 FROM sessions WHERE token=?').get(digest(first)),undefined);
    allowed=true;
    const second=issueSession(db,actor);
    connected.bind(second,actor,identity);
    ended=digest(second);
    assert.equal(await connected.valid(digest(second),actor),false);
  } finally { db.close(); }
});
