import { timingSafeEqual } from 'node:crypto'
import { getStore } from '@netlify/blobs'
import type { Config } from '@netlify/functions'

const STORE_NAME = 'vol-edge-config'
const CONFIG_KEY = 'cloud-config'
const MAX_TICKERS = 40
const TICKER_RE = /^[A-Z][A-Z0-9.-]{0,9}$/
const DEFAULT_TICKERS = ['GOOG', 'AMD', 'META', 'MSFT', 'NVDA', 'TSLA', 'AAPL', 'AMZN']

type CloudConfig = {
  tickers: string[]
  settings: {
    scan_push_enabled: boolean
    iv_a_push_enabled: boolean
  }
  revision: number
  updated_at: string
}

const defaultConfig = (): CloudConfig => ({
  tickers: [...DEFAULT_TICKERS],
  settings: {
    scan_push_enabled: false,
    iv_a_push_enabled: true,
  },
  revision: 0,
  updated_at: '',
})

function normalizeTickers(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const normalized = values
    .map((value) => String(value).trim().toUpperCase())
    .filter((value) => TICKER_RE.test(value))
  return Array.from(new Set(normalized)).slice(0, MAX_TICKERS)
}

function normalizedConfig(value: unknown): CloudConfig {
  const raw = value && typeof value === 'object' ? (value as Partial<CloudConfig>) : {}
  const tickers = normalizeTickers(raw.tickers)
  const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {}
  return {
    tickers: tickers.length ? tickers : [...DEFAULT_TICKERS],
    settings: {
      scan_push_enabled: Boolean(settings.scan_push_enabled),
      iv_a_push_enabled: settings.iv_a_push_enabled !== false,
    },
    revision: Number.isFinite(raw.revision) ? Number(raw.revision) : 0,
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : '',
  }
}

function bearerToken(request: Request): string {
  const header = request.headers.get('authorization') || ''
  return header.replace(/^Bearer\s+/i, '').trim()
}

function authorized(request: Request): boolean {
  const expected = process.env.VOL_EDGE_ADMIN_KEY || ''
  const supplied = bearerToken(request)
  if (!expected || !supplied) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(supplied)
  return a.length === b.length && timingSafeEqual(a, b)
}

function allowedOrigin(request: Request): string | null {
  const origin = request.headers.get('origin')
  if (!origin) return null
  if (origin === 'https://vol-edge-dashboard-yuehan.netlify.app') return origin
  if (origin === 'https://yan396.github.io') return origin
  if (/^https:\/\/[a-z0-9-]+--vol-edge-dashboard-yuehan\.netlify\.app$/.test(origin)) return origin
  if (/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin)) return origin
  return null
}

function responseHeaders(request: Request): HeadersInit {
  const origin = allowedOrigin(request)
  return {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    ...(origin
      ? {
          'access-control-allow-origin': origin,
          'access-control-allow-headers': 'authorization, content-type',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          vary: 'Origin',
        }
      : {}),
  }
}

function json(request: Request, value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: responseHeaders(request) })
}

async function loadConfig(): Promise<CloudConfig> {
  const store = getStore(STORE_NAME)
  const value = await store.get(CONFIG_KEY, { type: 'json', consistency: 'strong' })
  return normalizedConfig(value)
}

export default async (request: Request) => {
  if (request.method === 'OPTIONS') {
    if (!allowedOrigin(request)) return json(request, { error: 'Origin not allowed' }, 403)
    return new Response(null, { status: 204, headers: responseHeaders(request) })
  }

  if (request.method === 'GET') {
    const config = await loadConfig()
    return json(request, { ...config, can_edit: authorized(request) })
  }

  if (request.method !== 'POST') return json(request, { error: 'Method not allowed' }, 405)
  if (!process.env.VOL_EDGE_ADMIN_KEY) {
    return json(request, { error: 'Cloud editing is not configured' }, 503)
  }
  if (!authorized(request)) return json(request, { error: 'Admin key required' }, 401)

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return json(request, { error: 'Invalid JSON' }, 400)
  }

  const current = await loadConfig()
  let tickers = [...current.tickers]
  let settings = { ...current.settings }
  const action = String(body.action || '')

  if (action === 'add') {
    const ticker = String(body.ticker || '').trim().toUpperCase()
    if (!TICKER_RE.test(ticker)) return json(request, { error: 'Invalid ticker' }, 400)
    tickers = normalizeTickers([...tickers, ticker])
  } else if (action === 'remove') {
    const ticker = String(body.ticker || '').trim().toUpperCase()
    tickers = tickers.filter((value) => value !== ticker)
    if (!tickers.length) return json(request, { error: 'Watchlist cannot be empty' }, 400)
  } else if (action === 'replace') {
    tickers = normalizeTickers(body.tickers)
    if (!tickers.length) return json(request, { error: 'Watchlist cannot be empty' }, 400)
  } else if (action === 'settings') {
    const next = body.settings && typeof body.settings === 'object'
      ? (body.settings as Record<string, unknown>)
      : {}
    settings = {
      scan_push_enabled: Boolean(next.scan_push_enabled),
      iv_a_push_enabled: next.iv_a_push_enabled !== false,
    }
  } else {
    return json(request, { error: 'Unsupported action' }, 400)
  }

  const next: CloudConfig = {
    tickers,
    settings,
    revision: current.revision + 1,
    updated_at: new Date().toISOString(),
  }
  await getStore(STORE_NAME).setJSON(CONFIG_KEY, next)
  return json(request, { ...next, can_edit: true })
}

export const config: Config = {
  path: '/api/vol-edge-config',
}
