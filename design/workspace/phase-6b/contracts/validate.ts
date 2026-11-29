import type { Schema } from './schema-tools.ts'
import { definitions } from './v1.ts'
import type { Contract, ContractName } from './v1.ts'

export type ValidationIssue = { readonly path: string; readonly message: string }
export type Validation<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] }

type Check = (value: unknown) => string | undefined
const refine = <N extends ContractName>(test: (value: Contract<N>) => string | undefined): Check =>
  value => test(value as Contract<N>)

const duplicateIds = (items: readonly { readonly id: string }[]) =>
  new Set(items.map(({ id }) => id)).size !== items.length
const duplicateOmissions = (items: readonly Contract<'Omission'>[]) =>
  new Set(items.map(({ reason }) => reason)).size !== items.length

function splitsPair(text: string, index: number) {
  const previous = text.charCodeAt(index - 1)
  const current = text.charCodeAt(index)
  return previous >= 0xD800 && previous <= 0xDBFF && current >= 0xDC00 && current <= 0xDFFF
}

const semantics: Partial<Record<ContractName, Check>> = {
  Timestamp: refine<'Timestamp'>(value => {
    const millis = Date.parse(value)
    if (!Number.isFinite(millis) || new Date(millis).toISOString() !== value) return 'Expected a canonical UTC timestamp'
  }),
  Session: refine<'Session'>(session => {
    if (session.state === 'authenticated' && duplicateIds(session.workspaces)) return 'Repeated workspace ID'
  }),
  Scan: refine<'Scan'>(scan => {
    if (scan.updatedAt < scan.createdAt) return 'Update precedes creation'
    if ('finishedAt' in scan && scan.finishedAt !== scan.updatedAt) return 'Terminal timestamps differ'
  }),
  CheckedCoverage: refine<'CheckedCoverage'>(coverage => {
    if (duplicateOmissions(coverage.omissions)) return 'Repeated omission reason'
  }),
  UnsupportedCoverage: refine<'UnsupportedCoverage'>(coverage => {
    if (duplicateOmissions(coverage.omissions)) return 'Repeated omission reason'
  }),
  DisplayRange: refine<'DisplayRange'>(({ start, end }) => {
    if (start >= end) return 'Expected a nonempty display range'
  }),
  RedactedEvidence: refine<'RedactedEvidence'>(({ displayText, ranges }) => {
    let previousEnd = 0
    for (const { start, end } of ranges) {
      if (start < previousEnd || end > displayText.length || splitsPair(displayText, start) || splitsPair(displayText, end)) {
        return 'Display ranges must be ordered, nonoverlapping and aligned within the redacted line'
      }
      previousEnd = end
    }
  }),
  EvidenceLocation: refine<'EvidenceLocation'>(({ side, path }) => {
    if (side !== 'new') return 'The v1 analyzer reports head-side findings'
    if (path.split('/').some(part => !part)) return 'Expected a repository-relative file path'
  }),
  DiffFile: refine<'DiffFile'>(({ status, path, previousPath }) => {
    if (path.split('/').some(part => !part) || previousPath?.split('/').some(part => !part)) {
      return 'Expected a repository-relative file path'
    }
    if ((status === 'renamed') !== Boolean(previousPath) || previousPath === path) {
      return 'Renamed files need a distinct previous path'
    }
  }),
  DiffHunk: refine<'DiffHunk'>(({ kind, lines }) => {
    if (duplicateIds(lines)) return 'Repeated line ID in a hunk'
    let lastOld = 0
    let lastNew = 0
    for (const line of lines) {
      if ((kind === 'head_context') !== (line.kind === 'head_context')) return 'Line kind does not belong to this hunk'
      if ((line.oldLine !== null && line.oldLine <= lastOld) || (line.newLine !== null && line.newLine <= lastNew)) {
        return 'Line numbers must increase on each side'
      }
      lastOld = line.oldLine ?? lastOld
      lastNew = line.newLine ?? lastNew
    }
  }),
  FileDiff: refine<'FileDiff'>(({ file, hunks }) => {
    if (file.availability.state === 'unavailable' && (hunks.items.length || hunks.nextCursor !== null)) {
      return 'Unavailable files cannot return hunk data'
    }
    if (duplicateIds(hunks.items) || duplicateIds(hunks.items.flatMap(hunk => hunk.lines))) {
      return 'Repeated hunk or line ID in the page'
    }
  }),
  DiffFiles: refine<'DiffFiles'>(({ files }) => {
    if (duplicateIds(files.items)) return 'Repeated file ID in the page'
  }),
  ReviewHistory: refine<'ReviewHistory'>(({ occurrenceId, current, events }) => {
    if (duplicateIds(events.items)) return 'Repeated review event ID'
    let version: number | undefined
    for (const event of events.items) {
      if (event.occurrenceId !== occurrenceId || event.version > current.version
        || (version !== undefined && event.version !== version + 1)) return 'Events must belong to the occurrence and advance in order'
      if (event.version === current.version && event.status !== current.status) return 'Review status differs from the latest event'
      version = event.version
    }
    if ((events.nextCursor === null && (version ?? 0) !== current.version)
      || (events.nextCursor !== null && (version === undefined || version >= current.version))) {
      return 'Review page cursor does not agree with the version snapshot'
    }
  }),
  FindingQuery: refine<'FindingQuery'>(query => {
    if (query.fileId && !query.scanId) return 'File filters require a scan ID'
  }),
  FileDiffQuery: refine<'FileDiffQuery'>(query => {
    if (query.cursor && query.anchorLineId) return 'Use either an initial anchor or a continuation cursor'
  }),
  FindingsResponse: refine<'FindingsResponse'>(({ data }) => {
    if (duplicateIds(data.items)) return 'Repeated occurrence ID in the page'
  }),
  RepositoriesResponse: refine<'RepositoriesResponse'>(({ data }) => {
    if (duplicateIds(data.items)) return 'Repeated repository ID in the page'
  }),
  ScansResponse: refine<'ScansResponse'>(({ data }) => {
    if (duplicateIds(data.items)) return 'Repeated scan ID in the page'
  }),
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && (
    Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null
  )
}

const patterns = new Map<string, RegExp>()

// Returns the first failing field. All diagnostics are schema text, never payload values.
function check(schema: Schema, value: unknown, path: string): ValidationIssue | undefined {
  const issue = (message: string) => ({ path, message })
  if ('$ref' in schema) {
    const name = schema.$ref.slice('#/$defs/'.length)
    if (!Object.hasOwn(definitions, name)) return issue('Unknown contract reference')
    return checkDefinition(name as ContractName, value, path)
  }
  if ('const' in schema) return value === schema.const ? undefined : issue('Unexpected value')
  if ('enum' in schema) {
    return typeof value === 'string' && schema.enum.includes(value) ? undefined : issue('Unexpected option')
  }
  if ('anyOf' in schema) {
    return schema.anyOf.some(variant => !check(variant, value, path)) ? undefined : issue('No matching contract variant')
  }
  switch (schema.type) {
    case 'boolean':
      return typeof value === 'boolean' ? undefined : issue('Expected a boolean')
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value)
        && value >= (schema.minimum ?? Number.MIN_SAFE_INTEGER)
        && value <= (schema.maximum ?? Number.MAX_SAFE_INTEGER) ? undefined : issue('Expected an integer in range')
    case 'string': {
      if (typeof value !== 'string') return issue('Expected text')
      if (schema.minLength !== undefined || schema.maxLength !== undefined) {
        if (schema.maxLength !== undefined && value.length > schema.maxLength * 2) return issue('Text length is out of range')
        const length = Array.from(value).length
        if (length < (schema.minLength ?? 0) || length > (schema.maxLength ?? Infinity)) {
          return issue('Text length is out of range')
        }
      }
      if (schema.pattern) {
        let pattern = patterns.get(schema.pattern)
        if (!pattern) {
          pattern = new RegExp(schema.pattern, 'u')
          patterns.set(schema.pattern, pattern)
        }
        if (!pattern.test(value)) return issue('Text format is invalid')
      }
      return undefined
    }
    case 'array':
      if (!Array.isArray(value)) return issue('Expected an array')
      if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) {
        return issue('Array length is out of range')
      }
      for (let index = 0; index < value.length; index++) {
        const error = check(schema.items, value[index], path + '/' + index)
        if (error) return error
      }
      return undefined
    case 'object':
      if (!record(value)) return issue('Expected a JSON object')
      if (Object.keys(value).some(key => !Object.hasOwn(schema.properties, key))) return issue('Unexpected field')
      for (const key of schema.required) {
        if (!Object.hasOwn(value, key)) return { path: path + '/' + key, message: 'Field is required' }
      }
      for (const [key, field] of Object.entries(schema.properties)) {
        if (!Object.hasOwn(value, key)) continue
        const error = check(field, value[key], path + '/' + key)
        if (error) return error
      }
      return undefined
  }
}

function checkDefinition(name: ContractName, value: unknown, path: string): ValidationIssue | undefined {
  const error = check(definitions[name], value, path)
  if (error) return error
  const message = semantics[name]?.(value)
  return message ? { path, message } : undefined
}

export function validate<N extends ContractName>(name: N, value: unknown): Validation<Contract<N>> {
  const error = checkDefinition(name, value, '')
  return error ? { ok: false, issues: [error] } : { ok: true, value: value as Contract<N> }
}

function sameRevision(a: Contract<'Revision'>, b: Contract<'Revision'>) {
  return a.repositoryId === b.repositoryId && a.pullNumber === b.pullNumber && a.baseSha === b.baseSha
    && a.headSha === b.headSha && a.comparisonBaseSha === b.comparisonBaseSha
}

/** Bind an already validated finding to the targeted diff window and its run. */
export function evidenceLinkIssue(
  scan: Contract<'Scan'>,
  finding: Contract<'Finding'>,
  diff: Contract<'FileDiff'>,
): ValidationIssue | undefined {
  if (scan.state !== 'completed' || scan.outcome.kind !== 'findings'
    || scan.id !== finding.scanId || scan.id !== diff.scanId
    || !sameRevision(scan.target, finding.target) || !sameRevision(scan.target, diff.target)) {
    return { path: '/target', message: 'Evidence does not belong to the completed scan revision' }
  }
  const loc = finding.location
  const hunk = diff.hunks.items.find(item => item.id === loc.hunkId)
  const line = hunk?.lines.find(item => item.id === loc.lineId)
  if (scan.diffId !== diff.diffId || loc.diffId !== diff.diffId || loc.fileId !== diff.file.id || loc.path !== diff.file.path
    || !line || line.newLine !== loc.line || (line.kind === 'added') !== (finding.attribution === 'added_line')
    || line.displayText !== finding.evidence.displayText) {
    return { path: '/location', message: 'Evidence does not match the pinned redacted line' }
  }
  return undefined
}

/** Check a previously validated commit receipt, including an idempotent replay. */
export function reviewReceiptIssue(
  occurrenceId: string,
  request: Contract<'CreateReviewRequest'>,
  event: Contract<'ReviewEvent'>,
): ValidationIssue | undefined {
  if (event.occurrenceId !== occurrenceId || event.version !== request.expectedVersion + 1
    || event.status !== request.status || event.reason !== request.reason) {
    return { path: '/data', message: 'Review receipt differs from the submitted decision' }
  }
  return undefined
}

export const errorStatus = {
  AUTHENTICATION_REQUIRED: 401,
  SESSION_EXPIRED: 401,
  ACCESS_DENIED: 403,
  NOT_FOUND: 404,
  INVALID_REQUEST: 400,
  CURSOR_INVALID: 400,
  UNSUPPORTED_TARGET: 422,
  REPOSITORY_DISCONNECTED: 409,
  IDEMPOTENCY_CONFLICT: 409,
  SERVICE_UNAVAILABLE: 503,
  INTERNAL: 500,
  RATE_LIMITED: 429,
  REVIEW_VERSION_CONFLICT: 409,
  REVISION_STALE: 409,
} as const satisfies Record<Contract<'SafeError'>['code'], number>
