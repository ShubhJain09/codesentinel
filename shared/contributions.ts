export type ContributionKind='pull'|'issue'|'review';
export type Target={id:string;name:string};
export type InlineComment={path:string;baseRevision:string;headRevision:string;line:number;side:'LEFT'|'RIGHT';body:string;selected:boolean};
export type ContributionInput={
  kind:ContributionKind;target:Target;fork:Target;base:string;head:string;pull:number;draft:boolean;
  title:string;body:string;issueType:'bug'|'feature'|'documentation'|'technical';
  event:'COMMENT'|'APPROVE'|'REQUEST_CHANGES'|'INLINE';comments:InlineComment[];handoff:string;template:string;
};
export type ContributionDraft={id:string;version:number;updatedAt:string;input:ContributionInput;history:ContributionPreview[];evidence:string};
export type ContributionPreview={
  id:string;version:number;repository:string;actor:string|null;restriction:string;url:string;baseRevision:string|null;
  headRevision:string|null;headRepository:string|null;state:'prepared'|'superseded'|'sending'|'published'|'rejected'|'uncertain';
  operation:string;body:Record<string,unknown>;numberToReview:number;result:{number:number;url:string;author:string}|null;detail:string|null;
};
export type Comparison={
  repository:string;headRepository:string;title:string;baseRef:string;headRef:string;baseRevision:string;headRevision:string;
  state:string;author:string|null;url:string;files:{path:string;patch:string|null;added:number;removed:number;anchorCount:number;status?:string}[];
  commits:{sha:string;title:string;author:string}[];partial:boolean;
};
export type Research={revision:string;documents:{path:string;text:string}[];forms:IssueForm[];nativeIssueOnly:boolean;url:string;branches:string[];defaultBranch?:string;visibility?:string};
export type IssueForm={path:string;name:string;fields:{label:string;required:boolean;kind:'input'|'textarea'}[];supported:boolean};
export type Related={title:string;kind:'Pull request'|'Issue';state:string;url:string;number:number};
export type Advice={provider:string;model:string;summary:string;suggestions:{original:string;replacement:string;reason:string}[]};
export const contributionRoutes:Record<ContributionKind,string>={pull:'/app/pull-requests/compose',issue:'/app/issues/compose',review:'/app/pull-requests/review'};

export function blankContribution(kind:ContributionKind):ContributionInput {
  return {kind,target:{id:'',name:''},fork:{id:'',name:''},base:'',head:'',pull:0,draft:true,title:'',body:'',issueType:'bug',
    event:'COMMENT',comments:[],handoff:'',template:''};
}

export function markdownHref(value:string) {
  try {
    const url=new URL(value);
    return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null;
  } catch { return null; }
}
