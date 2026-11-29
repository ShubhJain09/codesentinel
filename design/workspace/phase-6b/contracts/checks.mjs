import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { contractRoots, jsonSchema } from './v1.ts'
import { errorStatus, evidenceLinkIssue, reviewReceiptIssue, validate } from './validate.ts'

const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const fixtures = readJson('../fixtures/v1.json')
const exported = readJson('./v1.schema.json')
const fixture = name => structuredClone(fixtures[name].value)
const rejects = (contract, value) => assert.equal(validate(contract, value).ok, false)

for (const [name, { contract, value, httpStatus }] of Object.entries(fixtures)) {
  test('fixture ' + name, () => {
    assert(contractRoots.includes(contract), 'Fixture targets a named wire contract')
    const result = validate(contract, value)
    assert.equal(result.ok, true, JSON.stringify(result))
    if (contract === 'ErrorResponse') assert.equal(errorStatus[value.error.code], httpStatus)
  })
}

test('portable export equals the schema used by the runtime validator', () => {
  assert.deepEqual(exported, jsonSchema)
  function walk(value) {
    if (!value || typeof value !== 'object') return
    if ('$ref' in value) assert(Object.hasOwn(exported.$defs, value.$ref.slice('#/$defs/'.length)), value.$ref)
    for (const nested of Object.values(value)) walk(nested)
  }
  walk(exported)
})

test('rejects incompatible versions and unexpected fields without echoing content', () => {
  const session = fixture('session')
  rejects('SessionResponse', { ...session, version: 2 })
  session.data.unexpectedClientSecret = 'unstored sample metadata'
  const result = validate('SessionResponse', session)
  assert.equal(result.ok, false)
  assert(!JSON.stringify(result).includes('unstored sample metadata'))
  assert(!JSON.stringify(result).includes('unexpectedClientSecret'))
})

test('local fixture IDs and malformed paths cannot pass live schema checks', () => {
  const scan = fixture('queued')
  scan.data.id = 'scan-0003'
  rejects('ScanResponse', scan)
  for (const path of ['../private', 'repo/../private', 'repo/./file', '/absolute', 'repo//file', 'repo\\file', 'repo/name\n']) {
    const finding = fixture('finding-a')
    finding.data.location.path = path
    rejects('FindingResponse', finding)
  }
})

test('rejections preserve distinctions between unsupported, no-match, failed and timed-out states', () => {
  const unsupported = fixture('unsupported-scope')
  rejects('ScanResponse', { ...unsupported, data: { ...unsupported.data, outcome: { kind: 'no_match' } } })
  const failed = fixture('failed')
  rejects('ScanResponse', { ...failed, data: { ...failed.data, outcome: { kind: 'no_match' } } })
  const timeout = fixture('timed-out')
  timeout.data.failure.code = 'engine_failed'
  rejects('ScanResponse', timeout)
  const scan = fixture('findings-scan')
  scan.data.outcome = { kind: 'findings', addedLineCount: 0, otherLineCount: 0 }
  rejects('ScanResponse', scan)
})

test('coverage cannot silently hide omitted inputs or report a full scan of zero files', () => {
  const partial = fixture('partial-no-match')
  partial.data.coverage.completeness = 'complete'
  rejects('ScanResponse', partial)
  const full = fixture('no-match')
  full.data.coverage.filesChecked = 0
  rejects('ScanResponse', full)
  const repeated = fixture('partial-no-match')
  repeated.data.coverage.omissions.push(repeated.data.coverage.omissions[0])
  rejects('ScanResponse', repeated)
})

test('two occurrences on the same redacted line keep separate identity and ranges', () => {
  const scan = fixture('findings-scan').data
  const file = fixture('file-diff').data
  const a = fixture('finding-a').data
  const b = fixture('finding-b').data
  assert.notEqual(a.id, b.id)
  assert.deepEqual(a.location, b.location)
  assert.notDeepEqual(a.evidence.ranges, b.evidence.ranges)
  assert.equal(evidenceLinkIssue(scan, a, file), undefined)
  assert.equal(evidenceLinkIssue(scan, b, file), undefined)
  const list = fixture('findings-with-shared-line')
  list.data.items[1].id = list.data.items[0].id
  rejects('FindingsResponse', list)
})

test('other-line findings use their own head-context anchor and attribution', () => {
  const scan = fixture('findings-scan').data
  const file = fixture('file-diff').data
  const finding = fixture('other-line-finding').data
  assert.equal(evidenceLinkIssue(scan, finding, file), undefined)
  finding.attribution = 'added_line'
  assert.equal(evidenceLinkIssue(scan, finding, file)?.path, '/location')
})

test('rejects evidence from another revision, snapshot or excerpt', () => {
  const scan = fixture('findings-scan').data
  const original = fixture('file-diff').data
  const finding = fixture('finding-a').data
  const wrongRevision = fixture('file-diff').data
  wrongRevision.target.comparisonBaseSha = 'f'.repeat(40)
  assert.equal(evidenceLinkIssue(scan, finding, wrongRevision)?.path, '/target')
  const wrongSnapshot = fixture('file-diff').data
  wrongSnapshot.diffId = scan.id
  assert.equal(evidenceLinkIssue(scan, finding, wrongSnapshot)?.path, '/location')
  finding.evidence.displayText = 'Changed display text'
  assert.equal(evidenceLinkIssue(scan, finding, original)?.path, '/location')
})

test('rejects duplicate line IDs, wrong side numbering and unavailable hunk content', () => {
  const duplicate = fixture('file-diff')
  duplicate.data.hunks.items[0].lines[1].id = duplicate.data.hunks.items[0].lines[0].id
  rejects('FileDiffResponse', duplicate)
  const side = fixture('file-diff')
  side.data.hunks.items[0].lines[1].oldLine = 12
  rejects('FileDiffResponse', side)
  const unavailable = fixture('file-diff')
  unavailable.data.file.availability = { state: 'unavailable', reason: 'binary' }
  rejects('FileDiffResponse', unavailable)
})

test('validates display ranges in UTF-16 and rejects overlap and partial surrogate pairs', () => {
  assert.equal(validate('RedactedEvidence', { displayText: 'A🧊B', ranges: [{ start: 1, end: 3 }] }).ok, true)
  for (const ranges of [
    [{ start: 1, end: 2 }], [{ start: 2, end: 3 }], [{ start: 3, end: 5 }],
    [{ start: 1, end: 3 }, { start: 1, end: 3 }], [{ start: 0, end: 0 }],
  ]) rejects('RedactedEvidence', { displayText: 'A🧊B', ranges })
})

test('requires canonical time and a supported filter scope', () => {
  rejects('Timestamp', '2026-02-31T00:00:00.000Z')
  rejects('Timestamp', '2026-11-28T00:00:00.000Z\n')
  rejects('FindingQuery', { fileId: fixture('file-diff').data.file.id })
  rejects('FindingQuery', { limit: 0 })
  rejects('FindingQuery', { limit: 101 })
  rejects('FindingQuery', { sort: 'arbitrary_field' })
  rejects('FileDiffQuery', { cursor: 'page_2', anchorLineId: fixture('finding-a').data.location.lineId })
  const failed = fixture('failed')
  failed.data.updatedAt = failed.data.createdAt
  rejects('ScanResponse', failed)
})

test('accepted-risk actions require a reason and a well-formed revision precondition', () => {
  const decision = fixture('accepted-risk-intent')
  for (const reason of [undefined, '', 'short', '          ', 'Reason has a trailing newline\n']) {
    rejects('CreateReviewRequest', { ...decision, reason })
  }
  rejects('CreateReviewRequest', { ...decision, expectedVersion: -1 })
  rejects('CreateReviewRequest', { ...decision, actor: 'caller-chosen identity' })
})

test('review receipts bind to the intent and occurrence across replays', () => {
  const intent = fixture('accepted-risk-intent')
  const event = fixture('accepted-risk-event').data
  const occurrence = fixture('finding-a').data.id
  assert.equal(reviewReceiptIssue(occurrence, intent, event), undefined)
  assert.equal(reviewReceiptIssue(occurrence, intent, structuredClone(event)), undefined)
  assert(reviewReceiptIssue(fixture('finding-b').data.id, intent, event))
  assert(reviewReceiptIssue(occurrence, intent, { ...event, version: 2 }))
  assert(reviewReceiptIssue(occurrence, intent, { ...event, reason: 'Different rationale.' }))
})

test('review history validates monotonic versions, ownership and final state', () => {
  const reordered = fixture('review-history')
  reordered.data.current.version = 2
  reordered.data.events.items[0].version = 2
  reordered.data.events.items.push(fixture('accepted-risk-event').data)
  rejects('ReviewHistoryResponse', reordered)
  const differentOccurrence = fixture('review-history')
  differentOccurrence.data.events.items[0].occurrenceId = fixture('finding-b').data.id
  rejects('ReviewHistoryResponse', differentOccurrence)
  const differentStatus = fixture('review-history')
  differentStatus.data.current.status = 'resolved'
  rejects('ReviewHistoryResponse', differentStatus)
})

test('safe error and mutation shapes have no arbitrary server text or provider writes', () => {
  const error = fixture('expired-session')
  rejects('ErrorResponse', { ...error, error: { ...error.error, message: 'Unexpected upstream text' } })
  assert.equal(errorStatus[fixture('stale-revision').error.code], 409)
  rejects('StartScanRequest', { ...fixture('scan-intent'), writeProviderComment: true })
})
