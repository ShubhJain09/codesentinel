import { academicPath, localContributionReview, PAGES_CONNECTED, useRemote } from './client';
import { lazy } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { useAcademic } from './client';
import { Action, Page, RequestState } from './Frame';
import { ConnectedCompare, FindingDetail, FindingsIndex, NewAcademicScan, ScanHistory, ScanReport } from './evidence/Scans';
import { GitHubIntegration } from './repositories/GitHub';
import { ConnectedOverview } from './evidence/ConnectedOverview';
import { ConnectedRepositories, ConnectedRepository } from './repositories/ConnectedRepositories';
import { ProfileCompletion } from './account/ProfileCompletion';
import { contributionRoutes,type ContributionKind } from '../../shared/contributions';
import './evidence/security-workspace.css';
import './management-v21.css';
import { PagesAuthenticator } from './account/PagesAuthenticator';
import { ConnectedPulls } from './repositories/ConnectedPulls';

const ContributionWorkspace=lazy(()=>import('./contributions/ContributionWorkspace').then(module=>({default:module.ContributionWorkspace})));
const PrePushWorkspace=lazy(()=>import('./contributions/PrePushWorkspace').then(module=>({default:module.PrePushWorkspace})));
const AccountProfile=lazy(()=>import('./account/AccountWorkspace').then(module=>({default:module.AccountProfile})));
const AccountSettingsPage=lazy(()=>import('./account/AccountWorkspace').then(module=>({default:module.AccountSettingsPage})));
const FirebaseWorkspace=lazy(()=>import('./compatibility/FirebaseWorkspace').then(module=>({default:module.FirebaseWorkspace})));
const PlatformAdministration=lazy(()=>import('./administration/PlatformAdministration').then(module=>({default:module.PlatformAdministration})));
const Administration=lazy(()=>import('./administration/OrganizationWorkspace').then(module=>({default:module.Administration})));
const Organizations=lazy(()=>import('./administration/OrganizationWorkspace').then(module=>({default:module.Organizations})));
const AcademicRuleReference=lazy(()=>import('./evidence/RuleCatalog').then(module=>({default:module.AcademicRuleReference})));
const ConnectedDetective=lazy(()=>import('./investigation/ConnectedDetective').then(module=>({default:module.ConnectedDetective})));
const ConnectedStudio=lazy(()=>import('./investigation/ConnectedStudio').then(module=>({default:module.ConnectedStudio})));

export function ConnectedWorkspace({workspaceId}: {workspaceId:string}) {
  const {pathname}=useLocation();
  const [query]=useSearchParams();
  const {session}=useAcademic();
  if(PAGES_CONNECTED)return <PagesWorkspace pathname={pathname} workspaceId={workspaceId}/>;
  const identifier=(name:string)=>/^live_[a-f0-9-]+$/.test(query.get(name)??'') ? query.get(name)! : '';
  const findingId=identifier('finding');
  const scanId=identifier('scan');
  const repository=pathname.match(/^\/app\/repositories\/(live_[a-f0-9-]+)$/);
  const finding=pathname.match(/^\/app\/scans\/(live_[a-f0-9-]+)\/findings\/(live_[a-f0-9-]+)$/);
  const report=pathname.match(/^\/app\/scans\/(live_[a-f0-9-]+)$/);
  if(finding)return <FindingDetail key={finding[2]} workspaceId={workspaceId} scanId={finding[1]!} findingId={finding[2]!}/>;
  if(report)return <ScanReport key={report[1]} workspaceId={workspaceId} scanId={report[1]!}/>;
  if(repository)return <ConnectedRepository workspaceId={workspaceId} repositoryId={repository[1]!}/>;
  const contributionKind=(Object.keys(contributionRoutes) as ContributionKind[]).find(kind=>contributionRoutes[kind]===pathname);
  if(contributionKind&&localContributionReview())return <ContributionWorkspace key={workspaceId+contributionKind} workspace={workspaceId} kind={contributionKind}/>;
  if(pathname==='/app/pre-push')return <PrePushWorkspace key={workspaceId} workspaceId={workspaceId}/>;
  if(pathname==='/app/complete-profile')return <ProfileCompletion/>;
  if(pathname==='/app')return <ConnectedOverview workspaceId={workspaceId}/>;
  if(pathname==='/app/new-scan')return <NewAcademicScan workspaceId={workspaceId}/>;
  if(pathname==='/app/scans/compare')return <ConnectedCompare workspaceId={workspaceId}/>;
  if(pathname==='/app/builds')return <Navigate to="/app/scans?view=builds" replace/>;
  if(pathname==='/app/scans')return <ScanHistory workspaceId={workspaceId}/>;
  if(pathname==='/app/findings')return <FindingsIndex workspaceId={workspaceId}/>;
  if(pathname==='/app/repositories')return <ConnectedRepositories workspaceId={workspaceId}/>;
  if(pathname==='/app/detective')return <ConnectedDetective key={findingId} workspaceId={workspaceId} findingId={findingId}/>;
  if(pathname==='/app/studio')return <ConnectedStudio key={scanId} workspaceId={workspaceId} scanId={scanId} findingId={findingId}/>;
  if(pathname==='/app/rules')return <AcademicRuleReference/>;
  if(pathname==='/app/pulls')return <ConnectedPulls key={workspaceId} workspaceId={workspaceId}/>;
  if(pathname==='/app/firebase-workspace'&&session.security?.firebasePreview)return <FirebaseWorkspace key={session.account?.id}/>;
  if(pathname==='/app/integrations')return <GitHubIntegration key={workspaceId} workspaceId={workspaceId}/>;
  if(['/app/org','/app/orgs','/app/members','/app/org/members'].includes(pathname))return <Organizations workspaceId={workspaceId}/>;
  if(pathname.startsWith('/app/org/'))return <Page title="Organization controls" summary="Membership and role management are connected. Environment provisioning and organization policy controls are deferred."><Action to="/app/org">Manage organization and members</Action></Page>;
  if(pathname==='/app/help')return <Page title="Workspace help" summary="Help for this connected evaluation workspace.">
    <section className="cs-core-panel"><p>Start a scan from a curated pull request or submit supported synthetic source. To recover a managed account, contact its organization owner.</p>
      <div className="cs-academic-controls"><Action to="/app/pulls">Pull requests and samples</Action><Action to="/app/rules">Rule reference</Action><Action to="/terms">Draft terms</Action></div>
    </section></Page>;
  if(pathname==='/app/profile'&&session.account)return <AccountProfile account={session.account}/>;
  if(pathname==='/app/settings'&&session.account)return <AccountSettingsPage account={session.account}/>;
  if(pathname==='/console/platform')return <PlatformAdministration key={session.account?.id}/>;
  if(pathname==='/console/owner'&&session.workspaces.find(item=>item.id===workspaceId)?.kind==='personal')return <Navigate to="/console/admin" replace/>;
  if(pathname==='/console/admin'||pathname==='/console/owner')return <Administration workspaceId={workspaceId} owner={pathname==='/console/owner'}/>;
  return <Page title="Connected view unavailable" summary="This route is available in the browser sample."><Action to="/app/sample">Open sample workspace</Action></Page>;
}

function PagesWorkspace({pathname,workspaceId}: {pathname:string;workspaceId:string}) {
  const {session}=useAcademic();
  const workspace=useRemote<{id:string;name:string;createdAt:string}>(
    pathname==='/app'?academicPath(workspaceId,'/personal'):'',false,workspaceId,
  );
  if(pathname==='/app/rules')return <AcademicRuleReference/>;
  if(pathname==='/app/settings')return <Page title="Settings" summary="Manage your sign-in security."><PagesAuthenticator/></Page>;
  if(pathname==='/app/profile'&&session.account)return <Page title="Profile" summary="Your verified CodeSentinel account.">
    <section className="cs-core-panel" aria-label="Profile details">
      <dl><dt>Display name</dt><dd>{session.account.name}</dd>
        <dt>Username</dt><dd>@{session.account.username}</dd><dt>Verified email</dt><dd>{session.account.email}</dd></dl>
    </section>
  </Page>;
  if(pathname==='/app')return <Page title={workspace.value?.name??'Personal workspace'}
    summary="Connected preview" actions={<Action to="/app/profile">View profile</Action>}>
    <RequestState loading={workspace.loading} error={workspace.error}>
      {workspace.value&&<section className="cs-core-panel" aria-label="Workspace access">
        <h2>Welcome, {session.account?.name}</h2>
        <p>Your verified account has access to this private personal workspace.</p>
        <p>Repository connections, organizations, scanning, live Detective, Studio execution and publishing are unavailable in this preview.</p>
        <Action to="/app/sample">Explore the browser sample</Action>
      </section>}
    </RequestState>
  </Page>;
  return <Page title={pathname==='/app/help'?'Workspace help':'Feature unavailable'}
    summary="The connected preview includes personal workspace access, profile details and the security rule reference.">
    <div className="cs-academic-controls"><Action to="/app">Back to workspace</Action>
      <Action to="/app/sample">Explore the browser sample</Action></div>
  </Page>;
}
