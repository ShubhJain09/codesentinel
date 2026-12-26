import { useEffect } from 'react';
import { academicPath, request, useAcademic, useRemote, workspaceChanged } from './client';
import type { ContributionDraft } from '../../shared/contributions';
import type { StudioRunHistory } from '../../shared/execution';
import type { PrePushReview, ReviewPreview } from '../../shared/prepush';
import type { AppConnection, DashboardOverview, Finding, FindingListItem, Member, Overview, Repository, Review, Scan, ScanDetail } from '../../shared/types';

type ContributionSummary = {id:string;title:string;updatedAt:string};

type WorkspaceResource = {
  '/overview': Overview;
  '/overview/dashboard': DashboardOverview;
  '/repositories': Repository[];
  '/repositories/:id': Repository;
  '/scans': Scan[];
  '/findings': FindingListItem[];
  '/members': Member[];
  '/github': {
    state:'configured'|'setup-required';
    allowed:string[];
    repositories:Repository[];
    app:AppConnection;
    appRepositories:Repository[];
    canImport:boolean;
  };
  '/prepush': ReviewPreview[];
  '/findings/:id': Finding & {scanId:string};
  '/findings/:id/reviews': Review[];
  '/scans/:id': ScanDetail;
  '/scans/:id/executions': StudioRunHistory;
  '/contributions?kind=pull': ContributionSummary[];
  '/contributions?kind=issue': ContributionSummary[];
  '/contributions?kind=review': ContributionSummary[];
  '/contributions/:id': ContributionDraft;
  '/prepush/:id': PrePushReview;
};

export function useWorkspaceResource<P extends keyof WorkspaceResource>(
  workspaceId: string, resource: P, options: { id?:string; enabled?:boolean; retain?:boolean; watch?:boolean; query?:URLSearchParams } = {},
) {
  const {session}=useAcademic();
  const allowed=session.account && session.workspaces.some(item=>item.id===workspaceId);
  const hasId=!resource.includes(':id') || !!options.id;
  const path=allowed&&hasId&&options.enabled!==false
    ? academicPath(workspaceId,resource.replace(':id',encodeURIComponent(options.id??'')))+(options.query?.size?'?'+options.query:'') : '';
  const result=useRemote<WorkspaceResource[P]>(path,options.retain,session.account?.id);
  const {reload}=result;
  useEffect(()=>{
    if(!path||!options.watch)return;
    const repositories=academicPath(workspaceId,'/repositories');
    const integration=academicPath(workspaceId,'/github');
    const scans=academicPath(workspaceId,'/scans');
    const changed=(event:Event)=>{
      const modified=(event as CustomEvent<string>).detail;
      const repositoryChange=modified===repositories||modified===integration+'/repositories'
        ||modified===integration+'-app/repositories'||modified===integration+'-app/connection';
      const dashboard=resource==='/overview/dashboard';
      if((resource==='/repositories'||resource==='/github'||resource==='/scans'||dashboard)&&repositoryChange
        ||(resource==='/scans'||dashboard)&&modified===scans
        ||dashboard&&modified.startsWith(academicPath(workspaceId,'/findings/')))reload();
    };
    window.addEventListener(workspaceChanged,changed);
    return ()=>window.removeEventListener(workspaceChanged,changed);
  },[path,resource,reload,workspaceId,options.watch]);
  return result;
}

export function saveFindingReview(workspaceId:string,findingId:string,data:{status:string;rationale:string;expectedVersion:number}) {
  return request<Review>(academicPath(workspaceId,'/findings/'+encodeURIComponent(findingId)+'/reviews'),{method:'POST',data});
}
