import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const base = process.env.VOL_EDGE_SITE_URL || 'https://vol-edge-dashboard-yuehan.netlify.app'
const expected = JSON.parse(await readFile(new URL('../frontend/dist/data/manifest.json', import.meta.url), 'utf8'))
async function getJson(path) {
  const response = await fetch(`${base}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(30000) })
  assert.equal(response.status, 200, `${path} HTTP status`)
  assert.match(response.headers.get('content-type') || '', /application\/json/, `${path} must not fall back to HTML`)
  return response.json()
}
const [config, manifest, cache] = await Promise.all([
  getJson('/api/vol-edge-config'), getJson('/data/manifest.json'), getJson('/data/cache.json'),
])
assert.ok(Array.isArray(config.tickers) && config.tickers.length, 'Cloud watchlist missing')
assert.equal(manifest.scanned_at, expected.scanned_at, 'Published snapshot differs from build')
assert.equal(cache.scanned_at, manifest.scanned_at, 'Cache/manifest timestamps disagree')
assert.deepEqual(manifest.tickers, expected.tickers, 'Published watchlist differs from build')
assert.deepEqual(cache.signals.map(row => row.ticker), manifest.tickers, 'Missing scan rows')
console.log(JSON.stringify({ verified: true, scanned_at: manifest.scanned_at, tickers: manifest.tickers, cloud_revision: config.revision }))
