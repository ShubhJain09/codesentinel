import type { Contract } from './v1.ts'

export type DataResult<T> =
  | { readonly kind: 'ready'; readonly value: T }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'unavailable'; readonly reason: 'offline' | 'scope_changed' }
  | { readonly kind: 'error'; readonly error: Contract<'SafeError'> }
  | { readonly kind: 'invalid_response' }

type SampleScanId = `scan-${string}`
type FixtureTarget = { readonly repository: string; readonly pullNumber: number }
type FixtureRepository = { readonly name: string; readonly description: string; readonly language: string }
type FixturePull = {
  readonly target: FixtureTarget
  readonly title: string
  readonly author: string
  readonly summary: string
  readonly headBranch: string
  readonly baseBranch: string
}
type FixtureFindingKey = { readonly scanId: SampleScanId; readonly fingerprint: string }
type FixtureFinding = FixtureFindingKey & {
  readonly ruleId: string
  readonly title: string
  readonly severity: Contract<'Severity'>
  readonly location: { readonly path: string; readonly line: number }
  readonly evidence: Contract<'RedactedEvidence'>
  readonly explanation: string
  readonly suggestion?: { readonly explanation: string; readonly example?: string }
  readonly status: Contract<'ReviewState'>['status']
}
type FixtureScan = {
  readonly id: SampleScanId
  readonly target: FixtureTarget
  readonly origin: 'sample' | 'local'
  readonly startedAt: string
  readonly engine: { readonly kind: 'highlight_added_lines'; readonly rulesetVersion: string }
  readonly filesChecked: number
  readonly addedLinesChecked: number
} & (
  | { readonly state: 'completed'; readonly outcome: 'findings'; readonly findingCount: number }
  | { readonly state: 'completed'; readonly outcome: 'no_match' }
  | { readonly state: 'failed'; readonly reason: string }
)
type FixtureDecision =
  | { readonly status: 'accepted_risk'; readonly reason: string }
  | { readonly status: Exclude<Contract<'ReviewState'>['status'], 'accepted_risk'>; readonly reason?: string }
type FixtureEvent = FixtureDecision & { readonly at: string; readonly actor: string }
type FixtureDiff = {
  readonly path: string
  readonly hunks: readonly {
    readonly header: string
    readonly lines: readonly {
      readonly kind: 'add' | 'del' | 'ctx'
      readonly oldNo: number | null
      readonly newNo: number | null
      readonly displayText: string
    }[]
  }[]
}

type Result<T> = Promise<DataResult<T>>
type Signal = AbortSignal
type Id = Contract<'LiveId'>
type PageQuery = Contract<'PageQuery'>

// Bound to an anonymous fixture store. No GitHub identity, synthetic SHA, or live session.
export interface FixtureWorkspaceData {
  readonly source: 'fixture'
  listRepositories(signal: Signal): Result<readonly FixtureRepository[]>
  getRepository(repository: string, signal: Signal): Result<FixtureRepository>
  listPullRequests(repository: string, signal: Signal): Result<readonly FixturePull[]>
  getPullRequest(target: FixtureTarget, signal: Signal): Result<FixturePull>
  listScans(signal: Signal): Result<readonly FixtureScan[]>
  getScan(scanId: SampleScanId, signal: Signal): Result<FixtureScan>
  startScan(target: FixtureTarget, signal: Signal): Result<FixtureScan>
  listFindings(scanId: SampleScanId | undefined, signal: Signal): Result<readonly FixtureFinding[]>
  getFinding(key: FixtureFindingKey, signal: Signal): Result<FixtureFinding>
  listDiffFiles(scanId: SampleScanId, signal: Signal): Result<readonly { readonly path: string }[]>
  getFileDiff(scanId: SampleScanId, path: string, signal: Signal): Result<FixtureDiff>
  getReviewHistory(key: FixtureFindingKey, signal: Signal): Result<readonly FixtureEvent[]>
  recordReview(key: FixtureFindingKey, draft: FixtureDecision, signal: Signal):
    Result<{ readonly event: FixtureEvent; readonly durability: 'browser' | 'session' }>
}

type Data<Envelope extends import('./v1.ts').ContractName> =
  Contract<Envelope> extends { readonly data: infer Payload } ? Payload : never

// Bound to one authorized workspace and session generation. Implement in the integration phase.
export interface LiveWorkspaceData {
  readonly source: 'live'
  readonly workspaceId: Id
  getWorkspace(signal: Signal): Result<Contract<'Workspace'>>
  listRepositories(query: Contract<'RepositoryQuery'>, signal: Signal): Result<Data<'RepositoriesResponse'>>
  getRepository(id: Id, signal: Signal): Result<Contract<'Repository'>>
  listPullRequests(repositoryId: Id, query: Contract<'PullRequestQuery'>, signal: Signal): Result<Data<'PullRequestsResponse'>>
  getPullRequest(repositoryId: Id, pullNumber: number, signal: Signal): Result<Contract<'PullRequest'>>
  listScans(query: Contract<'ScanQuery'>, signal: Signal): Result<Data<'ScansResponse'>>
  getScan(scanId: Id, signal: Signal): Result<Contract<'Scan'>>
  startScan(body: Contract<'StartScanRequest'>, key: string, signal: Signal): Result<Contract<'Scan'>>
  listFindings(query: Contract<'FindingQuery'>, signal: Signal): Result<Data<'FindingsResponse'>>
  getFinding(scanId: Id, occurrenceId: Id, signal: Signal): Result<Contract<'Finding'>>
  listDiffFiles(scanId: Id, query: PageQuery, signal: Signal): Result<Contract<'DiffFiles'>>
  getFileDiff(scanId: Id, fileId: Id, query: Contract<'FileDiffQuery'>, signal: Signal): Result<Contract<'FileDiff'>>
  getReviewHistory(scanId: Id, occurrenceId: Id, query: PageQuery, signal: Signal): Result<Contract<'ReviewHistory'>>
  recordReview(scanId: Id, occurrenceId: Id, body: Contract<'CreateReviewRequest'>, key: string, signal: Signal):
    Result<Contract<'ReviewEvent'>>
  getGitHubIntegration(signal: Signal): Result<Contract<'GitHubIntegration'>>
}

export type WorkspaceData = FixtureWorkspaceData | LiveWorkspaceData

export interface SessionData {
  getSession(signal: Signal): Result<Contract<'Session'>>
}
