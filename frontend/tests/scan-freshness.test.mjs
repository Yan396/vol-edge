import assert from 'node:assert/strict'
import test from 'node:test'
import { isSnapshotStale, normalizeScanTimestamp } from '../src/scanFreshness.ts'

test('opening rejects Friday and pre-open snapshots, including timezone-less legacy scans', () => {
  const now = Date.parse('2026-12-07T14:32:00Z')
  assert.equal(isSnapshotStale('2026-12-05T03:03:41Z', now), true)
  assert.equal(isSnapshotStale('2026-12-07T14:25:00Z', now), true)
  assert.equal(isSnapshotStale('2026-12-07T14:31:00', now), false)
  assert.equal(isSnapshotStale('invalid', now), true)
  assert.equal(normalizeScanTimestamp('2026-12-07T14:31:00'), '2026-12-07T14:31:00Z')
})

test('data expires without a request and future timestamps are rejected', () => {
  assert.equal(isSnapshotStale('2026-12-07T15:00:00Z', Date.parse('2026-12-07T15:31:00Z')), true)
  assert.equal(isSnapshotStale('2026-12-07T16:00:00Z', Date.parse('2026-12-07T15:31:00Z')), true)
  assert.equal(isSnapshotStale('2026-07-06T13:31:00Z', Date.parse('2026-07-06T13:32:00Z')), false)
})
