import axios from 'axios'
import { API_BASE, STATIC_DATA_BASE, STATIC_DATA_MODE } from './config'
import { isUsMarketOpenAt, US_MARKET_TIME_ZONE } from './marketHours'
import type {
  AppSettings,
  EarningsPlayData,
  MomentumBuyData,
  MomentumHistoryPoint,
  ScanResult,
  VolSignal,
} from './types'

const client = axios.create({ baseURL: API_BASE })
export const isStaticDataMode = STATIC_DATA_MODE

const STATIC_WATCHLIST_EDITS_KEY = 'vol_edge_watchlist_edits_v1'
const CLOUD_ADMIN_KEY_STORAGE = 'vol_edge_cloud_admin_key_v1'
const CLOUD_CONFIG_URL =
  String(import.meta.env.VITE_CLOUD_CONFIG_URL || '').trim() || '/api/vol-edge-config'

type CloudConfig = {
  tickers: string[]
  settings?: {
    scan_push_enabled?: boolean
    iv_a_push_enabled?: boolean
  }
  revision?: number
  updated_at?: string
  can_edit?: boolean
}

export class CloudAdminKeyRequiredError extends Error {
  constructor(message = 'Cloud admin key required') {
    super(message)
    this.name = 'CloudAdminKeyRequiredError'
  }
}

type StaticWatchlistEdits = {
  added: string[]
  removed: string[]
}

function normalizeTicker(ticker: string): string {
  return ticker.trim().toUpperCase()
}

function normalizeTickerList(tickers: string[]): string[] {
  return Array.from(new Set(tickers.map(normalizeTicker).filter(Boolean))).sort()
}

function readStaticWatchlistEdits(): StaticWatchlistEdits {
  try {
    const raw = localStorage.getItem(STATIC_WATCHLIST_EDITS_KEY)
    if (!raw) return { added: [], removed: [] }
    const parsed = JSON.parse(raw) as Partial<StaticWatchlistEdits>
    return {
      added: normalizeTickerList(Array.isArray(parsed.added) ? parsed.added : []),
      removed: normalizeTickerList(Array.isArray(parsed.removed) ? parsed.removed : []),
    }
  } catch {
    return { added: [], removed: [] }
  }
}

export function getCloudAdminKey(): string {
  try {
    return localStorage.getItem(CLOUD_ADMIN_KEY_STORAGE) || ''
  } catch {
    return ''
  }
}

export function clearCloudAdminKey(): void {
  try {
    localStorage.removeItem(CLOUD_ADMIN_KEY_STORAGE)
  } catch {
    /* Browser storage is optional. */
  }
}

async function fetchCloudConfig(adminKey = getCloudAdminKey()): Promise<CloudConfig> {
  const response = await fetch(CLOUD_CONFIG_URL, {
    cache: 'no-store',
    headers: adminKey ? { Authorization: `Bearer ${adminKey}` } : undefined,
  })
  if (!response.ok) {
    if (response.status === 401) throw new CloudAdminKeyRequiredError()
    throw new Error(`Cloud config unavailable (${response.status})`)
  }
  return (await response.json()) as CloudConfig
}

async function writeCloudConfig(body: Record<string, unknown>): Promise<CloudConfig> {
  const adminKey = getCloudAdminKey()
  if (!adminKey) throw new CloudAdminKeyRequiredError()
  const response = await fetch(CLOUD_CONFIG_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    if (response.status === 401) {
      clearCloudAdminKey()
      throw new CloudAdminKeyRequiredError('Cloud admin key is invalid')
    }
    const payload = (await response.json().catch(() => ({}))) as { error?: string }
    throw new Error(payload.error || `Cloud update failed (${response.status})`)
  }
  return (await response.json()) as CloudConfig
}

export async function verifyCloudAdminKey(adminKey: string): Promise<boolean> {
  const candidate = adminKey.trim()
  if (!candidate) return false
  const config = await fetchCloudConfig(candidate)
  if (!config.can_edit) return false
  try {
    localStorage.setItem(CLOUD_ADMIN_KEY_STORAGE, candidate)
    localStorage.removeItem(STATIC_WATCHLIST_EDITS_KEY)
  } catch {
    /* The key still works for this request even if storage is unavailable. */
  }
  return true
}

const staticSettings: AppSettings = {
  ibkr_enabled: false,
  ibkr_host: '127.0.0.1',
  ibkr_port: 4002,
  ibkr_client_id: 12,
  sell_threshold: 5,
  buy_threshold: -5,
  earnings_buffer_days: 7,
  forecast_horizon: 12,
  portfolio_size: 100000,
  feishu_webhook: '',
  scan_push_enabled: false,
  iv_a_push_enabled: true,
  alert_mode: false,
  alert_sensitivity: 'flip_only',
  last_alert_sent: '',
  watchlist: [],
}

function staticUrl(file: string) {
  return `${STATIC_DATA_BASE.replace(/\/$/, '')}/${file.replace(/^\//, '')}`
}

async function readStaticJson<T>(file: string, fallback?: T): Promise<T> {
  const res = await fetch(staticUrl(file), { cache: 'no-store' })
  if (!res.ok) {
    if (fallback !== undefined) return fallback
    throw new Error(`Static data missing: ${file}`)
  }
  return (await res.json()) as T
}

function normalizeStaticTimestamp(value: string | undefined): string | undefined {
  if (!value || !/[T ]/.test(value) || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return value
  return `${value}Z`
}

function withLiveStaticStatus(cached: ScanResult): ScanResult {
  const scannedAt = normalizeStaticTimestamp(cached.scanned_at) || ''
  const scannedAtMs = Date.parse(scannedAt)
  const ageMs = Date.now() - scannedAtMs
  const signals = cached.signals.map((signal) => ({
    ...signal,
    timestamp: normalizeStaticTimestamp(signal.timestamp) || '',
    iv_timestamp: normalizeStaticTimestamp(signal.iv_timestamp),
  }))

  return {
    ...cached,
    signals,
    scanned_at: scannedAt,
    market_open: isUsMarketOpenAt(),
    is_stale: !Number.isFinite(scannedAtMs) || ageMs > 30 * 60 * 1000,
  }
}

export function emptySignal(ticker: string): VolSignal {
  return {
    ticker: ticker.toUpperCase(),
    price: 0,
    atm_iv: null,
    ivr: null,
    ivp: null,
    momentum_score: 50,
    iv_grade: 'N/A',
    expected_move_pct: 0,
    expected_move_dollar: 0,
    straddle_cost_pct: 0,
    straddle_cost_dollar: 0,
    breakeven_up: 0,
    breakeven_down: 0,
    garch_rv: 0,
    spread_iv_rv: 0,
    vix_baseline: 0,
    net_edge: 0,
    signal: 'NO_DATA',
    kelly_f: 0,
    half_kelly: 0,
    ou_multiplier: 0,
    final_size_pct: 0,
    skew_25d: 0,
    days_to_earnings: null,
    earnings_flag: false,
    expiry: '',
    persistence: 0,
    iv_source: 'static',
    timestamp: '',
    notes: ['STATIC_DATA_NOT_FOUND'],
  }
}

export async function fetchCachedScan(): Promise<ScanResult> {
  if (STATIC_DATA_MODE) {
    const cached = await readStaticJson<ScanResult>('cache.json', {
      signals: [],
      vix_baseline: 0,
      scanned_at: '',
      count: 0,
      is_stale: true,
      market_open: false,
    })
    return withLiveStaticStatus(cached)
  }
  const { data } = await client.get<ScanResult>('/api/scan/cached')
  return data
}

export async function runFullScan(tickers?: string[]): Promise<ScanResult> {
  if (STATIC_DATA_MODE) return fetchCachedScan()
  const params = tickers?.length ? { tickers: tickers.join(',') } : {}
  const { data } = await client.get<ScanResult>('/api/scan', { params, timeout: 120000 })
  return data
}

export async function fetchTicker(symbol: string): Promise<VolSignal> {
  if (STATIC_DATA_MODE) {
    const cached = await fetchCachedScan()
    return (
      cached.signals.find((row) => row.ticker.toUpperCase() === symbol.toUpperCase()) ??
      emptySignal(symbol)
    )
  }
  const { data } = await client.get<VolSignal>(`/api/ticker/${encodeURIComponent(symbol)}`, {
    timeout: 120000,
  })
  return data
}

export async function fetchVolSeries(symbol: string, days = 30) {
  if (STATIC_DATA_MODE) {
    const sig = await fetchTicker(symbol)
    const date = (sig.iv_timestamp || sig.timestamp || new Date().toISOString()).slice(0, 10)
    return {
      dates: [date],
      atm_iv: [sig.atm_iv ?? 0],
      garch_rv: [sig.garch_rv ?? 0],
      iv_note: 'static_latest_scan',
    }
  }
  const { data } = await client.get<{
    dates: string[]
    atm_iv: number[]
    garch_rv: number[]
    iv_note: string
  }>(`/api/ticker/${encodeURIComponent(symbol)}/vol_series`, { params: { days } })
  return data
}

export async function fetchEdgeHistory(symbol: string, limit = 20) {
  if (STATIC_DATA_MODE) {
    const hist = await readStaticJson<
      { scanned_at?: string; by_ticker?: Record<string, { net_edge?: number | null; signal?: string }> }[]
    >('scan_history.json', [])
    const sym = symbol.toUpperCase()
    const points = hist
      .filter((entry) => entry.by_ticker?.[sym])
      .map((entry) => ({
        scanned_at: entry.scanned_at || '',
        net_edge: entry.by_ticker?.[sym]?.net_edge ?? null,
        signal: entry.by_ticker?.[sym]?.signal,
      }))
      .slice(-limit)
    return { ticker: sym, points }
  }
  const { data } = await client.get<{
    ticker: string
    points: { scanned_at: string; net_edge: number | null; signal?: string }[]
  }>(`/api/ticker/${encodeURIComponent(symbol)}/edge_history`, { params: { limit } })
  return data
}

export async function getWatchlistApi(): Promise<string[]> {
  if (STATIC_DATA_MODE) {
    try {
      const cloud = await fetchCloudConfig()
      if (Array.isArray(cloud.tickers) && cloud.tickers.length) {
        return normalizeTickerList(cloud.tickers)
      }
    } catch {
      /* Fall back to the published snapshot when the cloud endpoint is unavailable. */
    }
    const raw = await readStaticJson<string[] | { tickers?: string[] }>('watchlist.json', [])
    let base: string[]
    if (Array.isArray(raw)) base = raw
    else if (Array.isArray(raw.tickers)) base = raw.tickers
    else {
      const cached = await fetchCachedScan()
      base = cached.signals.map((row) => row.ticker)
    }

    const edits = readStaticWatchlistEdits()
    const removed = new Set(edits.removed)
    return normalizeTickerList([...base, ...edits.added]).filter((ticker) => !removed.has(ticker))
  }
  const { data } = await client.get<{ tickers: string[] }>('/api/watchlist')
  return data.tickers
}

export async function saveWatchlistApi(tickers: string[]) {
  if (STATIC_DATA_MODE) {
    const next = normalizeTickerList(tickers)
    const cloud = await writeCloudConfig({ action: 'replace', tickers: next })
    return normalizeTickerList(cloud.tickers)
  }
  const { data } = await client.post<{ tickers: string[] }>('/api/watchlist', { tickers })
  return data.tickers
}

export async function addTickerApi(ticker: string) {
  if (STATIC_DATA_MODE) {
    const symbol = normalizeTicker(ticker)
    const cloud = await writeCloudConfig({ action: 'add', ticker: symbol })
    return normalizeTickerList(cloud.tickers)
  }
  const { data } = await client.post<{ tickers: string[] }>('/api/watchlist/add', { ticker })
  return data.tickers
}

export async function removeTickerApi(symbol: string) {
  if (STATIC_DATA_MODE) {
    const ticker = normalizeTicker(symbol)
    const cloud = await writeCloudConfig({ action: 'remove', ticker })
    return normalizeTickerList(cloud.tickers)
  }
  const { data } = await client.delete<{ tickers: string[] }>(
    `/api/watchlist/${encodeURIComponent(symbol)}`,
  )
  return data.tickers
}

export async function getSettingsApi(): Promise<AppSettings> {
  if (STATIC_DATA_MODE) {
    const [settings, watchlist, cloud] = await Promise.all([
      readStaticJson<Partial<AppSettings>>('settings_public.json', {}),
      getWatchlistApi().catch(() => []),
      fetchCloudConfig().catch(() => null),
    ])
    return {
      ...staticSettings,
      ...settings,
      scan_push_enabled: cloud?.settings?.scan_push_enabled ?? false,
      iv_a_push_enabled: cloud?.settings?.iv_a_push_enabled ?? true,
      feishu_webhook: '',
      watchlist,
    }
  }
  const { data } = await client.get<AppSettings>('/api/settings')
  return data
}

export async function saveSettingsApi(partial: Partial<AppSettings>) {
  if (STATIC_DATA_MODE) {
    const cur = await getSettingsApi()
    const cloud = await writeCloudConfig({
      action: 'settings',
      settings: {
        scan_push_enabled: Boolean(partial.scan_push_enabled),
        iv_a_push_enabled: partial.iv_a_push_enabled !== false,
      },
    })
    return {
      ...cur,
      scan_push_enabled: cloud.settings?.scan_push_enabled ?? false,
      iv_a_push_enabled: cloud.settings?.iv_a_push_enabled ?? true,
      feishu_webhook: '',
    }
  }
  const { data } = await client.post<AppSettings>('/api/settings', partial)
  return data
}

export async function getMarketStatusApi(): Promise<{
  market_open: boolean
  timezone: string
  hours: string
}> {
  if (STATIC_DATA_MODE) {
    return {
      market_open: isUsMarketOpenAt(),
      timezone: US_MARKET_TIME_ZONE,
      hours: 'Mon-Fri 09:30-16:00 ET',
    }
  }
  const { data } = await client.get('/api/market-status')
  return data
}

export async function checkAlertsApi(): Promise<{
  sent: number
  checked: number
  reason?: string
  last_alert_sent?: string
}> {
  if (STATIC_DATA_MODE) return { sent: 0, checked: 0, reason: 'static_mode' }
  const { data } = await client.post('/api/alerts/check')
  return data
}

export async function fetchEarningsPlay(symbol: string): Promise<EarningsPlayData> {
  if (STATIC_DATA_MODE) {
    const sig = await fetchTicker(symbol)
    return {
      eligible: Boolean(sig.earnings_flag && (sig.days_to_earnings ?? 999) <= 7),
      ticker: symbol.toUpperCase(),
      days_to_earnings: sig.days_to_earnings,
      reason: 'Static Netlify snapshot includes scan rows only.',
    }
  }
  const { data } = await client.get<EarningsPlayData>(
    `/api/ticker/${encodeURIComponent(symbol)}/earnings-play`,
    { timeout: 120000 },
  )
  return data
}

export async function fetchMomentumBuy(symbol: string): Promise<MomentumBuyData> {
  if (STATIC_DATA_MODE) {
    const sig = await fetchTicker(symbol)
    return {
      ticker: symbol.toUpperCase(),
      iv_grade: sig.iv_grade || 'N/A',
      iv_color: String(sig.iv_grade || '').startsWith('A') ? 'teal' : 'gray',
      iv_advice: 'Static snapshot from the latest GitHub Actions scan.',
      ivr: sig.ivr ?? 0,
      ivp: sig.ivp ?? 0,
      atm_iv: sig.atm_iv ?? 0,
      momentum_score: sig.momentum_score ?? 50,
      direction: 'NEUTRAL',
      rsi: 0,
      mom_5d: 0,
      mom_20d: 0,
      macd_hist: 0,
      macd_cross: 'bearish',
      vol_ratio: 1,
      iv_score: sig.ivr == null ? 0 : Math.max(0, 100 - sig.ivr),
      entry_score: sig.momentum_score ?? 50,
      entry_rating: 'Snapshot only',
      strategy_suggestion: 'Open the local backend for live per-ticker momentum analysis.',
      strategy_color: 'gray',
      recommended_dte: 30,
      call_strike: 0,
      put_strike: 0,
      strike_note: 'Static mode does not recompute strikes.',
      option_cost_pct: 0,
      option_cost_dollar: 0,
    }
  }
  const { data } = await client.get<MomentumBuyData>(
    `/api/ticker/${encodeURIComponent(symbol)}/momentum-buy`,
    { timeout: 120000 },
  )
  return data
}

export async function fetchMomentumHistory(symbol: string, limit = 20): Promise<{
  ticker: string
  points: MomentumHistoryPoint[]
}> {
  if (STATIC_DATA_MODE) {
    const sym = symbol.toUpperCase()
    const hist = await readStaticJson<Record<string, MomentumHistoryPoint[]>>('momentum_history.json', {})
    return { ticker: sym, points: (hist[sym] || []).slice(-limit) }
  }
  const { data } = await client.get(`/api/momentum-history/${encodeURIComponent(symbol)}`, {
    params: { limit },
  })
  return data
}
