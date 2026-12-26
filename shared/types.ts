export type Role = 'owner' | 'admin' | 'member';
export type Language = 'python' | 'javascript' | 'typescript';
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type ReviewStatus = 'open' | 'in_review' | 'resolved' | 'false_positive' | 'accepted_risk';
export type Workspace = { id: string; name: string; kind: 'personal' | 'organization'; role: Role };
export type AcademicAccount = { id: string; name: string; username: string; email: string; bio?:string; github?:string; avatar?:string; birthDate?:string; mustChange?:boolean; managed?:boolean };
export type AuthProvider = 'google' | 'github';
export type OAuthSignupProfile = {provider:AuthProvider;name:string;email:string;avatar:string;destination:string};
export type AccountSecurityNotice={provider:AuthProvider;operation:'link'|'reauth';error?:string};
export type AuthCapabilities = Record<AuthProvider,boolean> & {email:boolean;totp:boolean;firebasePreview?:boolean;firebaseLive?:boolean;policies:{terms:string;privacy:string}};
export type AccountSecurity = AuthCapabilities & {
  emailVerifiedAt:string|null; hasPassword:boolean; totpEnabled:boolean; recent:boolean; providers:AuthProvider[];
  sessions:{id:string;created:number;expires:number;current:boolean}[];
  activity:{id:number;action:string;at:string}[];
  acceptances:{terms:string;privacy:string;at:string}[];
};
export type EmailDelivery = 'sent' | 'failed';
export type ProfileSetup = {mode:'live'|'test'|'unavailable';required:boolean;emailVerified:boolean;policiesAccepted:boolean;completed:boolean;verified:boolean;verifiedAt:string|null;masked:string;phoneCountry:string|null;resendAt:number|null;phase:'number'|'sending'|'code'|'expired'};
export type AcademicSession = {registrationRequired?:boolean;authenticatorEnabled?:boolean;onboarding?:{required:boolean;pending:boolean};verificationDelivery?:EmailDelivery;security?:AuthCapabilities;authStep?:'two-factor'|'verify-email'; account: AcademicAccount | null; workspaces: Workspace[]; detective: 'rules' | 'provider'; registration?:'invite'|'open'; detectiveIdentity?:DetectiveIdentity };
export type Repository = { id: string; name: string; kind: 'local' | 'fixture' | 'github'; integration?:'app' };
export type PullContext = {
  id: string;
  origin: 'sample-pr' | 'github-pr';
  repository: string;
  number: number;
  title: string;
  baseRef: string;
  headRef: string;
  baseRevision: string;
  headRevision: string;
  path: string;
  addedLines: number[];
};
export type PullOption = Omit<PullContext,'path'|'addedLines'> & {
  files:{path:string;language:Language|null;additions:number}[];
};
export type GitHubBranchContext = {
  id:string;origin:'github-branch';repository:string;path:string;headRef:string;headRevision:string;
};
export type PrePushContext={
  id:string;origin:'pre-push';repository:string;path:string;headRef:string;headRevision:string;
  baseRevision:string|null;addedLines:number[];
};
export type ScanContext=PullContext|GitHubBranchContext|PrePushContext;
export type AppConnection={state:'unconfigured'|'disconnected'|'authorized'|'reauthorize';login:string|null;installUrl?:string};
export type GitHubInstallation={id:number;account:string;type:'personal'|'organization';suspended:boolean;contents:boolean;contentsWrite?:boolean;pullWrite?:boolean;issueWrite?:boolean};
export type GitHubRepository={id:number;name:string;description:string;visibility:'internal'|'private'|'public';defaultBranch:string;fork:boolean};
export type Scan = {
  id: string;
  repositoryId: string | null;
  language: Language | 'unsupported';
  fileName: string;
  sha256: string;
  profile: 'uploaded' | 'fixture' | 'working-copy' | 'sample-pr' | 'github-pr' | 'github-branch' | 'pre-push';
  context?: ScanContext | null;
  parentScanId?: string | null;
  durationMs?: number | null;
  state: 'scanning' | 'completed' | 'failed' | 'timed_out';
  outcome: 'findings' | 'no_match' | null;
  filesChecked: number;
  findingsCount: number;
  rulesDigest: string;
  engineVersion: string;
  startedAt: string;
  finishedAt: string | null;
  failure: string | null;
};
export type Finding = {
  id: string;
  ruleId: string;
  severity: Severity;
  fileName: string;
  line: number;
  evidence: string;
  message: string;
  guidance: string;
  status: ReviewStatus;
  reviewVersion: number;
  fingerprint?: string | null;
};
export type FindingListItem = Pick<Finding,'id'|'ruleId'|'fileName'|'line'|'severity'|'status'|'message'> & {scanId:string;repositoryId?:string|null;repositoryName?:string|null;revision?:string|null;startedAt?:string};
export type Review = { status: ReviewStatus; rationale: string; actor: string; version: number; createdAt: string };
export type ScanDetail = { scan: Scan; source: string; findings: Finding[] };
export type WorkingCopy = { id: string; scanId: string; source: string; version: number; updatedAt: string };
export type Member = { id: string; username: string; name: string; role: Role; disabled?:boolean; managed?:boolean; mustChange?:boolean };
export type Overview = { severity:Record<Severity,number>; unique:number; scans: number; completed: number; failed: number; findings: number; open: number; recent: Scan[] };

export type OverviewRepository = Repository & {latest:Scan|null};
export type DashboardOverview = {
  days: {date:string;started:number;completed:number}[];
  scans:number;
  scannedPulls:number;
  findings:number;
  unique:number;
  awaiting:number;
  pendingSeverity:Record<Severity,number>;
  nextFinding:Pick<FindingListItem,'id'|'scanId'|'fileName'>|null;
  repositoryCount:number;
  repositories:OverviewRepository[];
  activity:{all:Scan[];findings:Scan[];failed:Scan[]};
};

export type ScanComparison = {baseline:string;current:string;introduced:Finding[];resolved:Finding[];unchanged:Finding[]};

export type AuditRecord = {id:string; actor:string; subject:string; action:string; at:string};

export type GitHubSummary = {name:string;defaultBranch:string;branches:{name:string;sha:string}[];pulls:{number:number;title:string;baseRef:string;headRef:string}[]};

export type StudioPatch = {line:number; before:string; after:string};
export type StudioProposal = StudioPatch & {scanId:string;findingId:string;fileName:string;sourceRevision:string;headRevision:string|null};
export type DetectiveIdentity = {provider:'groq'|'openai';model:string};
export type DetectiveAnswer = {answer:string;proposal?:StudioProposal}&({mode:'rules'}|({mode:'provider'}&DetectiveIdentity));
