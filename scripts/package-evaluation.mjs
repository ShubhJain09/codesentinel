import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

const target=resolve(process.argv[2]??'.local/phase8c-evaluation');
const files=[
  'server/main.ts','server/runtime-config.ts','server/db.ts','server/security.ts','server/service.ts','server/scanner.ts',
  'server/http-response.ts','server/scan-jobs.ts','server/publication-routes.ts','server/beta-publication.ts','server/workspace-admin-routes.ts','server/workspace-github-routes.ts','server/scan-records.ts','server/workspace-insights.ts','server/workspace-authorization.ts',
  'server/firebase/hosted.ts','server/firebase/live-config.ts','server/firebase/provider-config.ts','server/firebase/viva-auth.ts','server/firebase/connected-sessions.ts','server/firebase/operational.ts','server/firebase/identity.ts','server/firebase/legacy-password.ts','server/firebase/viva-policy.ts',
  'package.json','package-lock.json',
  'server/studio.ts','server/studio-client.ts','server/account-security.ts','server/account-session.ts','server/account-oauth-routes.ts','server/account-firebase-routes.ts','server/account-recovery-routes.ts','server/platform-routes.ts','server/account-email.ts','server/account-factors.ts','server/oauth.ts',
  'server/accounts.ts','server/pulls.ts','server/github.ts','server/detective.ts',
  'server/email-codes.ts','server/profile-completion.ts','server/sms-verification.ts',
  'server/github-app.ts','server/github-browse.ts',
  'server/prepush.ts','server/prepush-input.ts','server/prepush-publish.ts',
  'server/contributions.ts','server/contribution-github.ts',
  'server/fixtures/flagged.py','server/fixtures/safe.py','server/rules/academic.yml',
  'design/workspace/phase-6b/contracts/validate.ts','design/workspace/phase-6b/contracts/v1.ts',
  'design/workspace/phase-6b/contracts/schema-tools.ts',
  'deploy/semgrep/LICENSE','deploy/semgrep/COPYRIGHT','THIRD_PARTY_NOTICES.md',
  'shared/types.ts','shared/execution.ts','shared/policy.ts','shared/rules.ts','shared/proposals.ts',
  'shared/phone.ts','shared/prepush.ts','shared/contributions.ts',
];
const browserBuild=await realpath(process.env.CS_STATIC_DIR??'dist');
if(target===browserBuild||target.startsWith(browserBuild+sep)) {
  throw new Error('Choose a package directory outside the browser build.');
}

async function copyRegularFile(source,output) {
  if(!(await lstat(source)).isFile())throw new Error('Release packaging requires a regular file: '+source);
  await mkdir(dirname(output),{recursive:true});
  await copyFile(source,output);
}

async function copyBrowserDirectory(name,extensions) {
  const input=resolve(browserBuild,name);
  if(!(await lstat(input)).isDirectory())throw new Error('Expected a browser build directory: '+name);
  for(const entry of await readdir(input,{withFileTypes:true})) {
    const relative=name+'/'+entry.name;
    if(entry.isDirectory()&&name.startsWith('third-party-licenses')) {
      await copyBrowserDirectory(relative,extensions);
    } else if(!entry.isFile()||!extensions.test(entry.name)||entry.name.startsWith('.')) {
      throw new Error('Unexpected release asset: '+relative);
    } else {
      await copyRegularFile(resolve(browserBuild,relative),resolve(target,'dist',relative));
    }
  }
}

await mkdir(target,{mode:0o700});
for (const file of ['index.html','mark.svg','robots.txt','THIRD_PARTY_NOTICES.md']) {
  await copyRegularFile(resolve(browserBuild,file),resolve(target,'dist',file));
}
await copyBrowserDirectory('assets',/\.(?:css|glb|ico|jpe?g|js|png|svg|wasm|webp|woff2?)$/i);
await copyBrowserDirectory('third-party-licenses',/\.(?:md|txt)$/i);
for(const file of files)await copyRegularFile(file,resolve(target,file));
async function entries(path='') {
  const children=await readdir(target+'/'+path,{withFileTypes:true});
  const paths=[];
  for(const child of children) {
    const name=path+child.name;
    if(child.isDirectory()) paths.push(...await entries(name+'/'));
    else if(child.isFile()) paths.push(name);
    else throw new Error('Unsupported staged entry: '+name);
  }
  return paths;
}
const inventory=(await entries()).sort();
const lines=await Promise.all(inventory.map(async file=>{
  const hash=createHash('sha256').update(await readFile(target+'/'+file)).digest('hex');
  return hash+'  '+file;
}));
await writeFile(target+'/SHA256SUMS',lines.join('\n')+'\n');
console.log('Staged '+inventory.length+' checked files at '+target);
