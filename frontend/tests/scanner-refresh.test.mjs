import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { act, create } from 'react-test-renderer'

test('hosted page refreshes by default, receives new scans, ages failed data and recovers on focus', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date('2026-12-07T15:00:00Z') })
  const browser = new EventTarget()
  browser.location = { hostname: 'vol-edge-dashboard-yuehan.netlify.app' }
  globalThis.window = browser
  globalThis.localStorage = { getItem: () => null, setItem: () => {} }
  let requestCount = 0
  let stamp = '2026-12-05T03:03:41Z'
  let offline = false
  const oldFetch = globalThis.fetch
  globalThis.fetch = async () => {
    requestCount++
    if (offline) throw new Error('offline')
    return { ok: true, json: async () => ({ signals: [{ ticker: 'MU', price: 100, signal: 'BUY_VOL' }], scanned_at: stamp, count: 1, vix_baseline: 5 }) }
  }
  let tree
  try {
    const { useScanner } = await import('../src/hooks/useScanner.ts')
    let state
    function Harness() { state = useScanner(); return null }
    await act(async () => { tree = create(React.createElement(Harness)) })
    assert.equal(state.autoRefresh, true)
    assert.equal(state.refreshIntervalMs, 60000)
    assert.equal(state.isStale, true)
    const before = requestCount
    stamp = '2026-12-07T15:00:00Z'
    await act(async () => { t.mock.timers.tick(60000) })
    assert.ok(requestCount > before, 'a new snapshot is fetched without a click')
    assert.equal(state.lastScanned, stamp)
    assert.equal(state.isStale, false)
    offline = true
    await act(async () => { t.mock.timers.tick(31 * 60000) })
    assert.equal(state.isStale, true, 'old rows expire even while requests fail')
    offline = false
    stamp = new Date().toISOString()
    await act(async () => { browser.dispatchEvent(new Event('focus')) })
    assert.equal(state.lastScanned, stamp)
    assert.equal(state.isStale, false)
  } finally {
    if (tree) await act(async () => { tree.unmount() })
    globalThis.fetch = oldFetch
    delete globalThis.window
    delete globalThis.localStorage
    t.mock.timers.reset()
  }
})
