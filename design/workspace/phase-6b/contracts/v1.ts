import { array, boolean, enumeration, integer, literal, object, ref, string, union } from './schema-tools.ts'
import type { Schema } from './schema-tools.ts'

export const SCHEMA_ID = 'urn:codesentinel:workspace:api:v1'

const id = ref('LiveId')
const time = ref('Timestamp')
const revision = ref('Revision')
const label = string({ minLength: 1, maxLength: 160 })
const detail = string({ minLength: 1, maxLength: 2000 })
const exact = (pattern: string) => `^(?:${pattern})(?![\\s\\S])`
const sha = string({ pattern: exact('[a-f0-9]{40}') })
const lineNumber = integer(1)
const reasonPattern = exact('\\S(?:[\\s\\S]*\\S)?')
const acceptedReason = string({ minLength: 8, maxLength: 1000, pattern: reasonPattern })
const optionalReason = string({ minLength: 1, maxLength: 1000, pattern: reasonPattern })
const nonAcceptedStatus = enumeration('open', 'in_review', 'resolved')
const connectionState = enumeration('disconnected', 'permission_required', 'revoked')
const bodyLine = string({ maxLength: 16384, pattern: exact('[^\\r\\n\\u0000]*') })
const filePath = string({ minLength: 1, maxLength: 4096,
  pattern: exact('(?!/)(?!.*(?:^|/)\\.{1,2}(?:/|$))[^\\\\\\r\\n\\u0000]+') })
const version = literal(1)
const response = <const S extends Schema>(data: S) => object({ version, data })
const page = <const S extends Schema>(item: S) => object({
  items: array(item, 100),
  nextCursor: union(ref('Cursor'), literal(null)),
})
const pageQuery = { cursor: ref('Cursor'), limit: integer(1, 100) }
const q = string({ minLength: 1, maxLength: 160 })
const scanState = enumeration('queued', 'fetching', 'scanning', 'completed', 'failed', 'timed_out', 'cancelled')
const findingAttribution = enumeration('added_line', 'other_changed_file_line')
const reviewStatus = enumeration('open', 'in_review', 'resolved', 'accepted_risk')

const scanCore = {
  id,
  workspaceId: id,
  target: revision,
  engine: ref('Engine'),
  createdAt: time,
  updatedAt: time,
}
const findingCore = {
  id,
  scanId: id,
  target: revision,
  severity: ref('Severity'),
  rule: ref('Rule'),
  attribution: findingAttribution,
  location: ref('EvidenceLocation'),
  review: ref('ReviewState'),
}
const eventCore = { id, occurrenceId: id, actor: ref('Actor'), at: time, version: integer(1) }
const requestCore = { version, expectedVersion: integer() }
const errorCore = { requestId: id }

export const definitions = {
  LiveId: string({ pattern: exact('live_[A-Za-z0-9_-]{16,80}') }),
  Timestamp: string({ pattern: exact('\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z') }),
  Cursor: string({ minLength: 1, maxLength: 2048, pattern: exact('[A-Za-z0-9_.~-]+') }),
  IdempotencyKey: string({ pattern: exact('[A-Za-z0-9_-]{16,128}') }),
  Severity: enumeration('critical', 'high', 'medium', 'low', 'info'),
  Actor: object({ id, displayName: label }),
  Capabilities: object({ canReadSource: boolean, canRunScan: boolean, canReview: boolean, canManageIntegration: boolean }),
  Workspace: object({ id, name: label, capabilities: ref('Capabilities') }),
  Session: union(
    object({ state: literal('anonymous') }),
    object({ state: literal('authenticated'), actor: ref('Actor'), workspaces: array(ref('Workspace'), 100) }),
  ),
  Repository: object({
    id, workspaceId: id, provider: literal('github'), fullName: label,
    connection: union(
      object({ state: literal('connected'), installationId: id }),
      object({ state: connectionState }),
    ),
  }),
  Revision: object({ repositoryId: id, pullNumber: integer(1), baseSha: sha, headSha: sha, comparisonBaseSha: sha }),
  PullRequest: object({ target: revision, title: label, state: enumeration('open', 'closed', 'merged'), updatedAt: time }),
  Engine: object({
    kind: literal('semgrep_python'),
    version: label,
    rulesetId: label,
    rulesetVersion: label,
    rulesetDigest: string({ pattern: exact('sha256:[a-f0-9]{64}') }),
    attributionPolicy: literal('changed-files-added-first-v1'),
  }),
  Rule: object({ id: label, version: label, title: label, language: literal('python') }),
  Omission: object({
    reason: enumeration('unsupported_language', 'binary', 'deleted_file', 'unavailable_patch', 'size_limit', 'unavailable_source'),
    files: integer(1),
  }),
  CheckedCoverage: union(
    object({ scope: literal('changed_files'), completeness: literal('complete'), filesChecked: integer(1), omissions: array(ref('Omission'), 0) }),
    object({ scope: literal('changed_files'), completeness: literal('partial'), filesChecked: integer(1), omissions: array(ref('Omission'), 6, 1) }),
  ),
  UnsupportedCoverage: union(
    object({ scope: literal('changed_files'), completeness: literal('unsupported'), filesChecked: literal(0),
      reason: literal('no_changed_files'), omissions: array(ref('Omission'), 0) }),
    object({ scope: literal('changed_files'), completeness: literal('unsupported'), filesChecked: literal(0),
      reason: literal('no_eligible_changes'), omissions: array(ref('Omission'), 6, 1) }),
  ),
  Coverage: union(ref('CheckedCoverage'), ref('UnsupportedCoverage')),
  CompletedResult: union(
    object({ kind: literal('findings'), addedLineCount: integer(1), otherLineCount: integer() }),
    object({ kind: literal('findings'), addedLineCount: literal(0), otherLineCount: integer(1) }),
    object({ kind: literal('no_match') }),
  ),
  StartScanRequest: object({ version, target: revision }),
  Scan: union(
    object({ ...scanCore, state: enumeration('queued', 'fetching', 'scanning') }),
    object({ ...scanCore, state: literal('completed'), finishedAt: time, diffId: id, coverage: ref('CheckedCoverage'), outcome: ref('CompletedResult') }),
    object({ ...scanCore, state: literal('completed'), finishedAt: time, coverage: ref('UnsupportedCoverage'),
      outcome: object({ kind: literal('unsupported_scope') }) }, { diffId: id }),
    object({ ...scanCore, state: literal('failed'), finishedAt: time,
      failure: object({ code: enumeration('provider_fetch', 'engine_unavailable', 'engine_failed', 'diff_unavailable', 'snapshot_failed'), retryable: boolean }) }),
    object({ ...scanCore, state: literal('timed_out'), finishedAt: time,
      failure: object({ code: enumeration('fetch_deadline', 'engine_deadline'), retryable: boolean }) }),
    object({ ...scanCore, state: literal('cancelled'), finishedAt: time }),
  ),
  DisplayRange: object({ start: integer(), end: integer(1) }),
  EvidenceLocation: object({
    diffId: id, fileId: id, hunkId: id, lineId: id, path: filePath,
    side: enumeration('old', 'new'), line: lineNumber,
  }),
  RedactedEvidence: object({ displayText: bodyLine, ranges: array(ref('DisplayRange'), 16) }),
  SuggestedRemediation: object({ origin: literal('rule_catalog'), explanation: detail }, {
    example: object({ language: literal('python'), text: string({ minLength: 1, maxLength: 4000 }) }),
  }),
  ReviewState: union(
    object({ status: literal('open'), version: literal(0) }),
    object({ status: reviewStatus, version: integer(1) }),
  ),
  FindingSummary: object(findingCore),
  Finding: object({ ...findingCore, evidence: ref('RedactedEvidence'), explanation: detail }, {
    suggestion: ref('SuggestedRemediation'),
  }),
  DiffLine: union(
    object({ id, kind: literal('added'), oldLine: literal(null), newLine: lineNumber, displayText: bodyLine }),
    object({ id, kind: literal('removed'), oldLine: lineNumber, newLine: literal(null), displayText: bodyLine }),
    object({ id, kind: literal('context'), oldLine: lineNumber, newLine: lineNumber, displayText: bodyLine }),
    object({ id, kind: literal('head_context'), oldLine: literal(null), newLine: lineNumber, displayText: bodyLine }),
  ),
  DiffHunk: object({ id, kind: enumeration('patch', 'head_context'), lines: array(ref('DiffLine'), 1000, 1) }),
  DiffFile: object({
    id, path: filePath, status: enumeration('added', 'modified', 'renamed', 'deleted'),
    availability: union(
      object({ state: literal('available') }),
      object({ state: literal('partial'), reason: enumeration('truncated_patch', 'size_limit') }),
      object({ state: literal('unavailable'), reason: enumeration('binary', 'source_unavailable', 'patch_unavailable') }),
    ),
  }, { previousPath: filePath }),
  DiffFiles: object({ diffId: id, scanId: id, target: revision, files: page(ref('DiffFile')) }),
  FileDiff: object({ diffId: id, scanId: id, target: revision, file: ref('DiffFile'), hunks: page(ref('DiffHunk')) }),
  CreateReviewRequest: union(
    object({ ...requestCore, status: literal('accepted_risk'), reason: acceptedReason }),
    object({ ...requestCore, status: nonAcceptedStatus }, { reason: optionalReason }),
  ),
  ReviewEvent: union(
    object({ ...eventCore, status: literal('accepted_risk'), reason: acceptedReason }),
    object({ ...eventCore, status: nonAcceptedStatus }, { reason: optionalReason }),
  ),
  ReviewHistory: object({ occurrenceId: id, current: ref('ReviewState'), events: page(ref('ReviewEvent')) }),
  GitHubIntegration: union(
    object({ provider: literal('github'), workspaceId: id, state: literal('connected'), installationId: id, owner: label }),
    object({ provider: literal('github'), workspaceId: id, state: connectionState }),
  ),
  RepositoryQuery: object({}, { ...pageQuery, q, connection: enumeration('connected', 'disconnected', 'permission_required', 'revoked') }),
  PullRequestQuery: object({}, { ...pageQuery, q, state: enumeration('open', 'closed', 'merged') }),
  ScanQuery: object({}, { ...pageQuery, repositoryId: id, state: scanState }),
  FindingQuery: object({}, {
    ...pageQuery, q, repositoryId: id, scanId: id, fileId: id, severity: ref('Severity'),
    reviewStatus, attribution: findingAttribution, sort: enumeration('newest', 'severity'),
  }),
  PageQuery: object({}, pageQuery),
  FileDiffQuery: object({}, { ...pageQuery, anchorLineId: id }),
  SafeError: union(
    object({ ...errorCore, code: enumeration('AUTHENTICATION_REQUIRED', 'SESSION_EXPIRED', 'ACCESS_DENIED',
      'NOT_FOUND', 'INVALID_REQUEST', 'CURSOR_INVALID', 'UNSUPPORTED_TARGET', 'REPOSITORY_DISCONNECTED',
      'IDEMPOTENCY_CONFLICT', 'SERVICE_UNAVAILABLE', 'INTERNAL') }),
    object({ ...errorCore, code: literal('RATE_LIMITED'), retryAfterSeconds: integer(1, 86400) }),
    object({ ...errorCore, code: literal('REVIEW_VERSION_CONFLICT'), current: ref('ReviewState') }),
    object({ ...errorCore, code: literal('REVISION_STALE'), current: revision }),
  ),
  ErrorResponse: object({ version, error: ref('SafeError') }),
  SessionResponse: response(ref('Session')),
  WorkspaceResponse: response(ref('Workspace')),
  RepositoryResponse: response(ref('Repository')),
  RepositoriesResponse: response(page(ref('Repository'))),
  PullRequestsResponse: response(page(ref('PullRequest'))),
  PullRequestResponse: response(ref('PullRequest')),
  ScanResponse: response(ref('Scan')),
  ScansResponse: response(page(ref('Scan'))),
  FindingsResponse: response(page(ref('FindingSummary'))),
  FindingResponse: response(ref('Finding')),
  DiffFilesResponse: response(ref('DiffFiles')),
  FileDiffResponse: response(ref('FileDiff')),
  ReviewHistoryResponse: response(ref('ReviewHistory')),
  CreateReviewResponse: response(ref('ReviewEvent')),
  GitHubIntegrationResponse: response(ref('GitHubIntegration')),
} as const satisfies Readonly<Record<string, Schema>>

export type ContractName = keyof typeof definitions

type FromSchema<S extends Schema> =
  S extends { $ref: `#/$defs/${infer Name extends ContractName}` } ? FromSchema<(typeof definitions)[Name]> :
  S extends { const: infer Value } ? Value :
  S extends { enum: readonly (infer Value)[] } ? Value :
  S extends { anyOf: readonly (infer Variant extends Schema)[] } ? FromSchema<Variant> :
  S extends { type: 'array'; items: infer Item extends Schema } ? readonly FromSchema<Item>[] :
  S extends { type: 'object'; properties: infer Fields extends Readonly<Record<string, Schema>>; required: readonly (infer Key)[] }
    ? { readonly [K in keyof Fields as K extends Key ? K : never]-?: FromSchema<Fields[K]> }
      & { readonly [K in keyof Fields as K extends Key ? never : K]?: FromSchema<Fields[K]> } :
  S extends { type: 'integer' } ? number :
  S extends { type: 'boolean' } ? boolean :
  S extends { type: 'string' } ? string :
  never

export type Contract<Name extends ContractName> = FromSchema<(typeof definitions)[Name]>

export const contractRoots = [
  'IdempotencyKey', 'StartScanRequest', 'CreateReviewRequest',
  'RepositoryQuery', 'PullRequestQuery', 'ScanQuery', 'FindingQuery', 'PageQuery', 'FileDiffQuery',
  'ErrorResponse', 'SessionResponse', 'WorkspaceResponse', 'RepositoryResponse', 'RepositoriesResponse', 'PullRequestsResponse',
  'PullRequestResponse', 'ScanResponse', 'ScansResponse', 'FindingsResponse', 'FindingResponse',
  'DiffFilesResponse', 'FileDiffResponse', 'ReviewHistoryResponse', 'CreateReviewResponse', 'GitHubIntegrationResponse',
] as const satisfies readonly ContractName[]

export const jsonSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: SCHEMA_ID,
  title: 'CodeSentinel workspace wire contracts v1',
  $defs: definitions,
  anyOf: contractRoots.map(ref),
}
