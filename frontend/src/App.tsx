import { ArrowLeft, AlertTriangle, Clock3, LayoutGrid } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import * as api from './api'
import { EdgeHistoryChart } from './components/EdgeHistoryChart'
import { IvSourceBadge, MetricBadge } from './components/MetricBadge'
import { ScannerTable } from './components/ScannerTable'
import { SettingsPanel } from './components/SettingsPanel'
import { TickerCard } from './components/TickerCard'
import { VolChart } from './components/VolChart'
import { WatchlistManager } from './components/WatchlistManager'
import { useScannerContext } from './context/ScannerContext'
import { useWatchlist } from './hooks/useWatchlist'
import type { AppSettings, EarningsPlayData, MomentumBuyData, MomentumHistoryPoint, VolSignal } from './types'
import { formatScanTime, isSnapshotStale } from './scanFreshness'

const MOMENTUM_KEY = 'momentum_history'

function skewLabel(skew: number) {
  if (skew > 5) return 'Put-heavy (bearish flow bias)'
  if (skew < -2) return 'Call-heavy (bullish flow bias)'
  return 'Roughly symmetric skew'
}

function clamp01(v: number) {
  return Math.max(0, Math.min(100, v))
}

function loadMomentumHistoryLocal(ticker: string): MomentumHistoryPoint[] {
  try {
    const raw = localStorage.getItem(MOMENTUM_KEY)
    if (!raw) return []
    const all = JSON.parse(raw) as Record<string, MomentumHistoryPoint[]>
    return Array.isArray(all[ticker.toUpperCase()]) ? all[ticker.toUpperCase()] : []
  } catch {
    return []
  }
}

function saveMomentumHistoryLocal(ticker: string, point: MomentumHistoryPoint) {
  try {
    const raw = localStorage.getItem(MOMENTUM_KEY)
    const all = raw ? (JSON.parse(raw) as Record<string, MomentumHistoryPoint[]>) : {}
    const sym = ticker.toUpperCase()
    const arr = Array.isArray(all[sym]) ? all[sym] : []
    arr.push(point)
    all[sym] = arr.slice(-50)
    localStorage.setItem(MOMENTUM_KEY, JSON.stringify(all))
  } catch {
    /* ignore */
  }
}

export default function App() {
  const {
    signals,
    isLoading,
    lastScanned,
    vixBaseline,
    runScan,
    scanSingle,
    loadCached,
    autoRefresh,
    setAutoRefresh,
    refreshIntervalMs,
    setRefreshIntervalMs,
    connectionError,
    clearConnectionError,
    marketOpen,
    refreshMarketStatus,
    isStale,
    retryTicker,
  } = useScannerContext()

  const watchlist = useWatchlist()

  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [view, setView] = useState<'scan' | 'detail'>('scan')
  const [detailTicker, setDetailTicker] = useState<string | null>(null)
  const [detailSignal, setDetailSignal] = useState<VolSignal | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTab, setDetailTab] = useState<'overview' | 'stop' | 'earnings' | 'momentum'>('overview')
  const [volRows, setVolRows] = useState<{ date: string; atm_iv: number | null; garch_rv: number | null }[]>([])
  const [edgePts, setEdgePts] = useState<{ scanned_at: string; net_edge: number | null }[]>([])
  const [earningsPlay, setEarningsPlay] = useState<EarningsPlayData | null>(null)
  const [momentumBuy, setMomentumBuy] = useState<MomentumBuyData | null>(null)
  const [momentumHistory, setMomentumHistory] = useState<MomentumHistoryPoint[]>([])
  const displayedTimestamp = view === 'detail' ? detailSignal?.timestamp || lastScanned : lastScanned
  const hideStaleData = (isStale || isSnapshotStale(displayedTimestamp)) && marketOpen !== false

  const reloadSettings = useCallback(async () => {
    try {
      const s = await api.getSettingsApi()
      setSettings(s)
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => {
    void reloadSettings()
  }, [reloadSettings])

  useEffect(() => {
    void refreshMarketStatus()
  }, [refreshMarketStatus])

  useEffect(() => {
    const onPop = () => {
      setView('scan')
      void loadCached()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [loadCached])

  useEffect(() => {
    if (!settings?.alert_mode) return
    if (marketOpen !== true) return
    const run = async () => {
      try {
        const res = await api.checkAlertsApi()
        if (res.last_alert_sent) {
          setSettings((prev) => (prev ? { ...prev, last_alert_sent: res.last_alert_sent } : prev))
        }
      } catch {
        /* ignore alert check errors in UI loop */
      }
    }
    void run()
    const id = setInterval(() => {
      void run()
    }, 5 * 60 * 1000)
    return () => clearInterval(id)
  }, [settings?.alert_mode, marketOpen])

  const openDetail = async (t: string, initialTab: 'overview' | 'stop' | 'earnings' = 'overview') => {
    window.history.pushState({ view: 'detail', ticker: t }, '')
    setDetailTicker(t)
    setView('detail')
    setDetailLoading(true)
    setDetailTab(initialTab)
    setDetailSignal(null)
    setVolRows([])
    setEdgePts([])
    setEarningsPlay(null)
    setMomentumBuy(null)
    setMomentumHistory(loadMomentumHistoryLocal(t))
    try {
      const [sig, series, hist, ern, mom, momHist] = await Promise.all([
        scanSingle(t),
        api.fetchVolSeries(t, 30).catch(() => ({ dates: [], atm_iv: [], garch_rv: [] })),
        api.fetchEdgeHistory(t, 20),
        api.fetchEarningsPlay(t).catch(() => null),
        api.fetchMomentumBuy(t).catch(() => null),
        api.fetchMomentumHistory(t, 20).catch(() => ({ ticker: t, points: [] })),
      ])
      setDetailSignal(sig)
      const rows = series.dates.map((d, i) => ({
        date: d,
        atm_iv: series.atm_iv[i] ?? null,
        garch_rv: series.garch_rv[i] ?? null,
      }))
      setVolRows(rows)
      setEdgePts(hist.points)
      setEarningsPlay(ern)
      setMomentumBuy(mom)
      const backendPts = momHist.points ?? []
      const localPts = loadMomentumHistoryLocal(t)
      const merged = [...localPts, ...backendPts].slice(-50)
      setMomentumHistory(merged)
      if (mom && mom.ivp != null) {
        saveMomentumHistoryLocal(t, {
          timestamp: new Date().toISOString(),
          entry_score: mom.entry_score,
          momentum_score: mom.momentum_score,
          iv_score: mom.iv_score,
          direction: mom.direction,
          rsi: mom.rsi,
          mom_5d: mom.mom_5d,
          ivp: mom.ivp,
          volume_ratio: mom.vol_ratio,
        })
      }
      if (initialTab === 'earnings' && !(ern?.eligible && (sig.days_to_earnings ?? 999) <= 7)) {
        setDetailTab('overview')
      }
    } catch (e) {
      console.error(e)
      try {
        const sig = await scanSingle(t)
        setDetailSignal(sig)
      } catch {
        setDetailSignal({
          ticker: t,
          signal: 'NO_DATA',
          price: 0,
          atm_iv: 0,
          ivr: 0,
          ivp: 0,
          momentum_score: 50,
          iv_grade: 'N/A',
          expected_move_pct: 0,
          expected_move_dollar: 0,
          straddle_cost_pct: 0,
          straddle_cost_dollar: 0,
          breakeven_up: 0,
          breakeven_down: 0,
          garch_rv: null,
          spread_iv_rv: null,
          vix_baseline: 0,
          net_edge: null,
          kelly_f: 0,
          half_kelly: 0,
          ou_multiplier: 0,
          final_size_pct: 0,
          skew_25d: 0,
          days_to_earnings: null,
          earnings_flag: false,
          expiry: '',
          persistence: 0,
          iv_source: 'error',
          timestamp: '',
          notes: [],
          error: 'Failed to load detail',
        })
      }
    } finally {
      setDetailLoading(false)
    }
  }

  const portfolio = settings?.portfolio_size ?? 100000
  const sellTh = settings?.sell_threshold ?? 5
  const buyTh = settings?.buy_threshold ?? -5

  const visibleSignals = useMemo(() => {
    const wanted = new Set(watchlist.tickers.map((ticker) => ticker.toUpperCase()))
    const rows = new Map(
      signals
        .filter((signal) => watchlist.loading || wanted.has(signal.ticker.toUpperCase()))
        .map((signal) => [signal.ticker.toUpperCase(), signal]),
    )
    for (const ticker of watchlist.tickers) {
      const symbol = ticker.toUpperCase()
      if (!rows.has(symbol)) rows.set(symbol, api.emptySignal(symbol))
    }
    return Array.from(rows.values())
  }, [signals, watchlist.loading, watchlist.tickers])

  const onSaveSettings = async (patch: Partial<AppSettings>) => {
    const merged = await api.saveSettingsApi(patch)
    setSettings(merged)
    await watchlist.refresh()
  }

  const hedge = useMemo(() => {
    if (!detailSignal || !detailSignal.atm_iv || detailSignal.net_edge == null) return null
    const spreadDelta = (detailSignal.net_edge / detailSignal.atm_iv) * 10
    const spreadPctAbs = Math.abs(spreadDelta)
    const spreadFrac = Math.max(0, spreadPctAbs / 100)
    const centerDelta = Math.max(0.05, Math.min(0.95, 0.5 + detailSignal.skew_25d / 200))
    const putStrike = detailSignal.price * (1 - spreadFrac)
    const callStrike = detailSignal.price * (1 + spreadFrac)
    let structure = 'Neutral stance — wait for stronger edge confirmation'
    if (detailSignal.signal === 'SELL_VOL') {
      structure = `Short Strangle — sell ${(-spreadPctAbs).toFixed(2)}Δ put / +${spreadPctAbs.toFixed(2)}Δ call`
    } else if (detailSignal.signal === 'BUY_VOL') {
      structure = 'Long Straddle — buy ATM or slight bias per skew'
    }
    return {
      spreadDelta,
      spreadPctAbs,
      centerDelta,
      putStrike,
      callStrike,
      structure,
    }
  }, [detailSignal])

  const payoffData = useMemo(() => {
    if (!detailSignal || !hedge || detailSignal.price <= 0) return []
    const spot = detailSignal.price
    const k = spot
    const putK = hedge.putStrike
    const callK = hedge.callStrike
    const straddlePrem = detailSignal.straddle_cost_dollar
    const stranglePrem = straddlePrem * 0.75
    const rows = []
    for (let i = 0; i <= 40; i++) {
      const s = spot * (0.7 + (0.6 * i) / 40)
      const longStraddle = Math.max(0, s - k) + Math.max(0, k - s) - straddlePrem
      const longStrangle = Math.max(0, putK - s) + Math.max(0, s - callK) - stranglePrem
      rows.push({
        stock: Number(s.toFixed(2)),
        straddle: Number(longStraddle.toFixed(2)),
        strangle: Number(longStrangle.toFixed(2)),
      })
    }
    return rows
  }, [detailSignal, hedge])

  const momentumChartData = useMemo(() => {
    return momentumHistory.map((p, idx) => ({
      ...p,
      tsLabel:
        p.timestamp && !Number.isNaN(Date.parse(p.timestamp))
          ? new Date(p.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : `#${idx + 1}`,
      flip:
        idx > 0 &&
        momentumHistory[idx - 1] &&
        String(momentumHistory[idx - 1].direction) !== String(p.direction),
    }))
  }, [momentumHistory])

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-6">
      <div className="mb-3 flex justify-end">
        <a
          href="https://project-index-jul-2026.netlify.app"
          className="inline-flex items-center gap-2 rounded border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 font-mono text-xs text-gray-300 transition-colors hover:border-accent/40 hover:text-accent"
        >
          <LayoutGrid className="h-3.5 w-3.5" />
          Project Index
        </a>
      </div>
      {connectionError && (
        <div className="mb-4 flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-100">
          <span>{connectionError}</span>
          <button type="button" onClick={clearConnectionError} className="text-xs underline">
            Dismiss
          </button>
        </div>
      )}

      {hideStaleData && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>数据已过期或尚未收到本场扫描，旧价格和信号已隐藏。最后成功扫描：{formatScanTime(displayedTimestamp)}。{api.isStaticDataMode ? '正在等待云端更新。' : '请开始新扫描。'}</span>
          {view === 'detail' && <button type="button" className="underline" onClick={() => setView('scan')}>回到扫描列表</button>}
        </div>
      )}

      {marketOpen === true && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.08] px-4 py-2 text-sm text-emerald-100">
          <Clock3 className="h-4 w-4 shrink-0" />
          开盘时段 · 09:30–16:00 ET · {api.isStaticDataMode ? '云端约每15分钟扫描，页面自动同步；Yahoo Finance 非逐笔实时行情' : '本地扫描'}
        </div>
      )}

      {marketOpen === false && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-yellow-500/35 bg-yellow-500/10 px-4 py-2 text-sm text-yellow-100">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          休市时段 · 当前为上次扫描快照（{formatScanTime(lastScanned)}），价格和信号仅作历史参考
        </div>
      )}

      {view === 'scan' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-white/[0.08] bg-[#0b0d11]/80 p-4 sm:p-5">
            <WatchlistManager
              tickers={watchlist.tickers}
              loading={watchlist.loading}
              onAdd={watchlist.addTicker}
              onRemove={watchlist.removeTicker}
            />
          </section>
          <ScannerTable
            signals={hideStaleData ? [] : visibleSignals}
            isLoading={isLoading}
            lastScanned={lastScanned}
            vixBaseline={vixBaseline}
            onRunScan={() => void runScan(watchlist.tickers)}
            onOpenSettings={() => setSettingsOpen(true)}
            onSelectTicker={(t) => void openDetail(t, 'overview')}
            onOpenEarningsPlay={(t) => void openDetail(t, 'earnings')}
            onRetryTicker={(t) => void retryTicker(t)}
            autoRefresh={autoRefresh}
            onAutoRefresh={setAutoRefresh}
            refreshIntervalMs={refreshIntervalMs}
            onRefreshIntervalMs={setRefreshIntervalMs}
            emptyWatchlist={watchlist.tickers.length === 0 && !watchlist.loading}
            waitingForFreshData={hideStaleData}
          />
        </div>
      )}

      {view === 'detail' && detailTicker && !hideStaleData && (
        <div className={`space-y-4 ${detailSignal?.earnings_flag ? 'opacity-95' : ''}`}>
          <button
            type="button"
            onClick={() => {
              if (window.history.length > 1) {
                window.history.back()
              } else {
                setView('scan')
                void loadCached()
              }
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.08] px-3 py-1.5 font-mono text-xs text-gray-200 hover:bg-white/[0.04]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to scanner
          </button>

          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-sans text-2xl font-semibold tracking-tight text-white">
              {detailTicker}
            </h2>
            {detailSignal && (
              <MetricBadge
                signal={detailSignal.signal}
                earningsFlag={detailSignal.earnings_flag}
                ivSource={detailSignal.iv_source === 'yfinance' ? 'yfinance' : undefined}
              />
            )}
            {detailLoading && (
              <span className="font-mono text-xs text-gray-500">Refreshing computation…</span>
            )}
          </div>

          <div className="inline-flex rounded-lg border border-white/[0.08] bg-black/20 p-1">
            <button
              type="button"
              onClick={() => setDetailTab('overview')}
              className={`rounded px-3 py-1.5 font-mono text-xs ${
                detailTab === 'overview' ? 'bg-accent/20 text-accent' : 'text-gray-400 hover:text-gray-200'
              }`}
            >
              Overview
            </button>
            <button
              type="button"
              onClick={() => setDetailTab('stop')}
              className={`rounded px-3 py-1.5 font-mono text-xs ${
                detailTab === 'stop' ? 'bg-accent/20 text-accent' : 'text-gray-400 hover:text-gray-200'
              }`}
            >
              Stop Loss
            </button>
            <button
              type="button"
              onClick={() => setDetailTab('momentum')}
              className={`rounded px-3 py-1.5 font-mono text-xs ${
                detailTab === 'momentum'
                  ? 'bg-sky-400/25 text-sky-200'
                  : 'text-gray-400 hover:text-gray-200'
              }`}
            >
              Momentum Buy
            </button>
            {detailSignal?.days_to_earnings != null && detailSignal.days_to_earnings <= 7 && (
              <button
                type="button"
                onClick={() => setDetailTab('earnings')}
                className={`rounded px-3 py-1.5 font-mono text-xs ${
                  detailTab === 'earnings'
                    ? 'bg-amber-400/25 text-amber-200'
                    : 'text-gray-400 hover:text-gray-200'
                }`}
              >
                Earnings Play
              </button>
            )}
          </div>

          {detailTab === 'overview' && (
            <div className="grid gap-4 lg:grid-cols-[minmax(280px,40%)_minmax(0,1fr)]">
            <div className="space-y-2">
              {detailSignal && (
                <>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-2">
                    <TickerCard
                      label="ATM IV"
                      value={detailSignal.atm_iv == null ? '—' : detailSignal.atm_iv}
                      unit={detailSignal.atm_iv == null ? '' : '%'}
                      trend="neutral"
                    />
                    <div className="rounded-lg border border-white/[0.08] bg-card px-3 py-2.5">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-gray-500">
                        IV Rank (IVR)
                      </div>
                      <div className="mt-1 font-mono text-lg font-semibold text-gray-100">
                        {detailSignal.ivr == null ? '—' : `${detailSignal.ivr.toFixed(1)}%`}
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded bg-white/[0.06]">
                        <div
                          className={`h-full ${
                            detailSignal.ivr != null && detailSignal.ivr > 80
                              ? 'bg-sell'
                              : detailSignal.ivr != null && detailSignal.ivr < 20
                                ? 'bg-buy'
                                : 'bg-gray-400'
                          }`}
                          style={{ width: `${clamp01(detailSignal.ivr ?? 0)}%` }}
                        />
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/[0.08] bg-card px-3 py-2.5">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-gray-500">
                        IV Percentile (IVP)
                      </div>
                      <div className="mt-1 font-mono text-lg font-semibold text-gray-100">
                        {detailSignal.ivp == null ? '—' : `${detailSignal.ivp.toFixed(1)}%`}
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded bg-white/[0.06]">
                        <div
                          className={`h-full ${
                            detailSignal.ivp != null && detailSignal.ivp > 80
                              ? 'bg-sell'
                              : detailSignal.ivp != null && detailSignal.ivp < 20
                                ? 'bg-buy'
                                : 'bg-gray-400'
                          }`}
                          style={{ width: `${clamp01(detailSignal.ivp ?? 0)}%` }}
                        />
                      </div>
                    </div>
                    <TickerCard
                      label="GARCH RV"
                      value={detailSignal.garch_rv}
                      unit="%"
                      trend="neutral"
                      sub={<span>persistence α+β ≈ {detailSignal.persistence.toFixed(3)}</span>}
                    />
                    <TickerCard
                      label="IV − RV spread"
                      value={detailSignal.spread_iv_rv}
                      unit="%"
                      trend={detailSignal.spread_iv_rv == null ? 'neutral' : detailSignal.spread_iv_rv >= 0 ? 'positive' : 'negative'}
                    />
                    <TickerCard label="VIX baseline" value={detailSignal.vix_baseline} unit="%" />
                    <TickerCard
                      label="Net edge"
                      value={detailSignal.net_edge}
                      unit="%"
                      trend={
                        detailSignal.net_edge == null ? 'neutral' : detailSignal.net_edge >= sellTh
                          ? 'positive'
                          : detailSignal.net_edge <= buyTh
                            ? 'negative'
                            : 'neutral'
                      }
                    />
                    <TickerCard label="Half Kelly" value={detailSignal.half_kelly} unit="%" />
                    <TickerCard
                      label={`Suggested $ (portfolio ${portfolio.toLocaleString()})`}
                      value={
                        portfolio > 0 && detailSignal.net_edge != null
                          ? `$${((portfolio * (detailSignal.final_size_pct ?? 0)) / 100).toLocaleString(undefined, { maximumFractionDigits: 0 })}`
                          : '—'
                      }
                      trend="neutral"
                    />
                    <TickerCard label="OU multiplier" value={detailSignal.ou_multiplier} />
                    <TickerCard
                      label="25Δ skew"
                      value={detailSignal.skew_25d}
                      unit="%"
                      sub={<span>{skewLabel(detailSignal.skew_25d)}</span>}
                    />
                    <TickerCard
                      label="Days to earnings"
                      value={
                        detailSignal.days_to_earnings == null
                          ? '—'
                          : String(detailSignal.days_to_earnings)
                      }
                    />
                    <TickerCard label="Expiry" value={detailSignal.expiry || '—'} />
                    <div className="rounded-lg border border-white/[0.08] bg-card px-3 py-2">
                      <div className="text-[11px] uppercase tracking-wide text-gray-500">
                        IV source
                      </div>
                      <div className="mt-2">
                        <IvSourceBadge src={detailSignal.iv_source} />
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-white/[0.06] bg-black/25 p-3 font-mono text-[11px] text-gray-500">
                    <div className="mb-1 text-gray-400">Notes</div>
                    {detailSignal.notes?.length ? (
                      <ul className="list-inside list-disc space-y-0.5">
                        {detailSignal.notes.map((n) => (
                          <li key={n}>{n}</li>
                        ))}
                      </ul>
                    ) : (
                      <span>—</span>
                    )}
                  </div>
                  {hedge && (
                    <div className="rounded-lg border border-white/[0.08] bg-card p-3">
                      <h3 className="mb-2 font-sans text-sm font-semibold text-white">HEDGE PARAMETERS</h3>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <TickerCard
                          label="Spread width ±Δ"
                          value={hedge.spreadDelta}
                          unit="%"
                          trend={hedge.spreadDelta >= 0 ? 'positive' : 'negative'}
                        />
                        <TickerCard label="Center Delta" value={hedge.centerDelta.toFixed(3)} />
                      </div>
                      <div className="mt-2 space-y-1 font-mono text-xs text-gray-300">
                        <div>{hedge.structure}</div>
                        <div className="text-gray-400">
                          Strike approx: put ${hedge.putStrike.toFixed(2)} / call ${hedge.callStrike.toFixed(2)}
                        </div>
                        <div>
                          Expected Move: ±${detailSignal.expected_move_dollar.toFixed(2)} (±
                          {detailSignal.expected_move_pct.toFixed(2)}%)
                        </div>
                        <div>
                          Est. Straddle Cost: ${detailSignal.straddle_cost_dollar.toFixed(2)} per share / $
                          {(detailSignal.straddle_cost_dollar * 100).toFixed(2)} per contract
                        </div>
                        <div>
                          Breakeven: above ${detailSignal.breakeven_up.toFixed(2)} or below $
                          {detailSignal.breakeven_down.toFixed(2)}
                        </div>
                        <div className="text-gray-400">
                          Stock needs to move more than ±{detailSignal.straddle_cost_pct.toFixed(2)}% to
                          profit.
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="space-y-4">
              <div>
                <h3 className="mb-2 font-sans text-sm font-medium text-gray-300">
                  IV vs GARCH conditional vol (last 30 sessions)
                </h3>
                <p className="mb-2 text-[11px] text-gray-500">
                  ATM IV is shown at the current chain level across the window (free data lacks a full
                  historical ATM IV series). GARCH line is filtered conditional volatility from one
                  model fit.
                </p>
                <VolChart data={volRows} />
              </div>
              <div>
                <h3 className="mb-2 font-sans text-sm font-medium text-gray-300">
                  Net edge history (recent scans)
                </h3>
                <p className="mb-2 text-[11px] text-gray-500">
                  Bars use stored scan snapshots from this dashboard. Run more full scans to build
                  history.
                </p>
                {edgePts.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-white/[0.1] bg-card px-4 py-8 text-center text-sm text-gray-500">
                    No history yet — run at least one full watchlist scan.
                  </div>
                ) : (
                  <EdgeHistoryChart points={edgePts} sellThreshold={sellTh} buyThreshold={buyTh} />
                )}
              </div>
              <div>
                <h3 className="mb-2 font-sans text-sm font-medium text-gray-300">Payoff diagram</h3>
                <div className="h-[260px] rounded-lg border border-white/[0.08] bg-card p-3">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={payoffData} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                      <XAxis
                        dataKey="stock"
                        tick={{ fill: '#6B7280', fontSize: 10 }}
                        tickFormatter={(v) => `$${v}`}
                      />
                      <YAxis tick={{ fill: '#6B7280', fontSize: 10 }} tickFormatter={(v) => `$${v}`} />
                      <Tooltip
                        contentStyle={{
                          background: '#111318',
                          border: '1px solid rgba(255,255,255,0.1)',
                          borderRadius: 8,
                          fontFamily: 'JetBrains Mono',
                          fontSize: 12,
                        }}
                        formatter={(v: number, n: string) => [`$${v.toFixed(2)}`, n]}
                        labelFormatter={(v) => `Stock $${v}`}
                      />
                      {detailSignal && (
                        <ReferenceLine
                          x={detailSignal.price}
                          stroke="#9ca3af"
                          strokeDasharray="4 4"
                          label={{ value: 'spot', position: 'top', fill: '#9ca3af', fontSize: 10 }}
                        />
                      )}
                      <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
                      <Line
                        type="monotone"
                        dataKey="straddle"
                        stroke="#00D4AA"
                        strokeWidth={2}
                        dot={false}
                        name="Long Straddle"
                      />
                      <Line
                        type="monotone"
                        dataKey="strangle"
                        stroke="#FF4D6D"
                        strokeWidth={2}
                        dot={false}
                        name="Long Strangle"
                      />
                      {detailSignal && (
                        <>
                          <ReferenceLine x={detailSignal.breakeven_down} stroke="#fbbf24" strokeDasharray="2 3" />
                          <ReferenceLine x={detailSignal.breakeven_up} stroke="#fbbf24" strokeDasharray="2 3" />
                          <ReferenceDot x={detailSignal.breakeven_down} y={0} r={4} fill="#fbbf24" />
                          <ReferenceDot x={detailSignal.breakeven_up} y={0} r={4} fill="#fbbf24" />
                        </>
                      )}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
            </div>
          )}

          {detailTab === 'stop' && detailSignal && (
            <div className="rounded-xl border border-white/[0.08] bg-card p-4">
              <h3 className="mb-3 font-sans text-sm font-semibold text-white">Exit if...</h3>
              <ul className="space-y-2 font-mono text-xs text-gray-300">
                <li>
                  <span className="text-gray-100">Hard stop:</span>{' '}
                  {detailSignal.signal === 'SELL_VOL'
                    ? 'net edge drops below sell threshold (sell edge invalidated)'
                    : detailSignal.signal === 'BUY_VOL'
                      ? 'net edge rises above buy threshold (buy edge invalidated)'
                      : 'signal loses directional edge and turns neutral'}
                </li>
                <li>
                  <span className="text-gray-100">Vega stop:</span>{' '}
                  ATM IV moves more than 20% against position direction
                  {detailSignal.signal === 'SELL_VOL'
                    ? ' (IV expansion hurts short vol)'
                    : detailSignal.signal === 'BUY_VOL'
                      ? ' (IV crush hurts long vol)'
                      : ''}
                </li>
                <li>
                  <span className="text-gray-100">Time stop:</span>{' '}
                  {detailSignal.signal === 'SELL_VOL'
                    ? 'take off at 50% max profit target; avoid holding too late into expiry'
                    : detailSignal.signal === 'BUY_VOL'
                      ? 'close at 21 DTE if thesis has not played out'
                      : 'review at 21 DTE or when signal quality deteriorates'}
                </li>
              </ul>
            </div>
          )}

          {detailTab === 'earnings' && (
            <div className="rounded-xl border border-amber-400/25 bg-card p-4">
              {earningsPlay?.eligible ? (
                <div className="space-y-4">
                  <h3 className="font-sans text-sm font-semibold text-amber-100">Earnings Play</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <TickerCard
                      label="Implied Move"
                      value={`±${(earningsPlay.implied_move_pct ?? 0).toFixed(2)}% / ±$${(earningsPlay.implied_move_dollar ?? 0).toFixed(2)}`}
                    />
                    <TickerCard
                      label="Directional bias"
                      value={earningsPlay.directional_bias ?? 'No clear bias'}
                      trend={
                        earningsPlay.directional_bias?.includes('Bullish')
                          ? 'positive'
                          : earningsPlay.directional_bias?.includes('Bearish')
                            ? 'negative'
                            : 'neutral'
                      }
                    />
                  </div>

                  <div className="rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2">
                    <div className="text-[11px] uppercase tracking-wide text-gray-500">Win rate</div>
                    <div className="mt-1 font-mono text-sm text-gray-100">
                      {(earningsPlay.up_count ?? 0)}/{(earningsPlay.historical_rows ?? []).length} UP
                    </div>
                  </div>

                  {earningsPlay.skew_history_conflict && (
                    <div className="rounded-lg border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
                      <div className="font-semibold">⚠️ Skew vs History Conflict</div>
                      <div className="mt-1">
                        {earningsPlay.skew_history_conflict_note ||
                          'Market positioning bullish but historical base rate bearish — higher uncertainty'}
                      </div>
                    </div>
                  )}

                  <div className="rounded-lg border border-white/[0.08] bg-black/20 p-3">
                    <div className="mb-2 text-xs uppercase tracking-wide text-gray-400">
                      Historical earnings moves (last 6)
                    </div>
                    <table className="w-full text-left text-xs">
                      <thead className="text-gray-500">
                        <tr>
                          <th className="py-1">Quarter</th>
                          <th className="py-1">Actual Move</th>
                          <th className="py-1">Direction</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(earningsPlay.historical_rows ?? []).map((r) => (
                          <tr key={r.quarter} className="border-t border-white/[0.05]">
                            <td className="py-1.5 font-mono text-gray-300">{r.quarter}</td>
                            <td
                              className={`py-1.5 font-mono ${
                                r.actual_move_pct >= 0 ? 'text-buy' : 'text-sell'
                              }`}
                            >
                              {r.actual_move_pct.toFixed(2)}%
                            </td>
                            <td className={`py-1.5 ${r.direction === 'UP' ? 'text-buy' : 'text-sell'}`}>
                              {r.direction}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="rounded-lg border border-white/[0.08] bg-black/20 p-3">
                    <div className="mb-1 text-xs uppercase tracking-wide text-gray-400">
                      Avg historical move vs implied move
                    </div>
                    <div className="space-y-2">
                      <BarRow
                        label="Avg historical"
                        value={earningsPlay.avg_historical_move_pct ?? 0}
                        color="bg-sky-400"
                      />
                      <BarRow
                        label="Implied now"
                        value={earningsPlay.implied_move_pct ?? 0}
                        color="bg-amber-400"
                      />
                    </div>
                    <div className="mt-2 font-mono text-xs text-gray-300">
                      Edge assessment: {earningsPlay.edge_assessment}
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <TickerCard
                      label="Suggested strikes"
                      value={`OTM call $${(earningsPlay.otm_call_target ?? 0).toFixed(2)} / OTM put $${(earningsPlay.otm_put_target ?? 0).toFixed(2)}`}
                    />
                    <div className="rounded-lg border border-red-400/25 bg-red-500/10 px-3 py-2 text-xs text-red-100">
                      This is directional speculation, not vol arbitrage. Size accordingly — max 2-3%
                      portfolio per trade.
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-sm text-gray-400">
                  {earningsPlay?.reason ?? 'Earnings play only available when days_to_earnings <= 7.'}
                </div>
              )}
            </div>
          )}

          {detailTab === 'momentum' && (
            <div className="space-y-4 rounded-xl border border-sky-400/20 bg-card p-4">
              {momentumBuy ? (
                <>
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className={`rounded-lg border p-4 ${
                      momentumBuy.entry_rating.includes('Strong')
                        ? 'border-buy/40 bg-buy/10'
                        : momentumBuy.entry_rating.includes('Okay')
                          ? 'border-yellow-400/40 bg-yellow-400/10'
                          : 'border-sell/40 bg-sell/10'
                    }`}>
                      <div className="text-xs uppercase tracking-wide text-gray-300">Entry Rating</div>
                      <div className="mt-1 font-mono text-xl font-semibold text-white">
                        {momentumBuy.entry_rating}
                      </div>
                    </div>
                    <div className={`rounded-lg border p-4 ${
                      momentumBuy.direction.startsWith('CALL')
                        ? 'border-buy/40 bg-buy/10'
                        : momentumBuy.direction.startsWith('PUT')
                          ? 'border-sell/40 bg-sell/10'
                          : 'border-gray-500/40 bg-black/20'
                    }`}>
                      <div className="text-xs uppercase tracking-wide text-gray-300">Direction Signal</div>
                      <div className="mt-1 font-mono text-xl font-semibold text-white">
                        {momentumBuy.direction === 'CALL'
                          ? 'CALL 📈'
                          : momentumBuy.direction === 'PUT'
                            ? 'PUT 📉'
                            : 'NEUTRAL ⚪'}
                      </div>
                    </div>
                  </div>

                  <div
                    className={`rounded-lg border bg-black/20 p-3 ${
                      momentumBuy.strategy_color === 'teal'
                        ? 'border-l-4 border-l-buy border-buy/30'
                        : momentumBuy.strategy_color === 'yellow'
                          ? 'border-l-4 border-l-yellow-400 border-yellow-400/30'
                          : momentumBuy.strategy_color === 'orange'
                            ? 'border-l-4 border-l-orange-400 border-orange-400/30'
                            : momentumBuy.strategy_color === 'gray'
                              ? 'border-l-4 border-l-gray-400 border-gray-400/30'
                              : 'border-l-4 border-l-sell border-sell/30'
                    }`}
                  >
                    <div className="font-mono text-sm font-semibold text-gray-100">
                      {momentumBuy.strategy_suggestion}
                    </div>
                    {momentumBuy.strategy_suggestion.startsWith('STRADDLE') && (
                      <div className="mt-1 text-xs text-gray-300">
                        Call ${momentumBuy.call_strike.toFixed(2)} / Put ${momentumBuy.put_strike.toFixed(2)} | Combined
                        cost ~${(momentumBuy.option_cost_dollar * 2).toFixed(2)}/share (
                        ${(momentumBuy.option_cost_dollar * 200).toFixed(2)}/straddle)
                      </div>
                    )}
                    {momentumBuy.straddle_note && (
                      <div className="mt-1 text-xs text-gray-400">{momentumBuy.straddle_note}</div>
                    )}
                  </div>

                  <div className="rounded-lg border border-white/[0.08] bg-black/20 p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <div className="text-xs uppercase tracking-wide text-gray-400">IV Affordability</div>
                      <span className="rounded border border-white/[0.15] px-2 py-0.5 font-mono text-xs text-gray-200">
                        {momentumBuy.iv_grade}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded bg-white/[0.06]">
                      <div className="h-full bg-sky-400" style={{ width: `${clamp01(momentumBuy.ivr ?? 0)}%` }} />
                    </div>
                    <div className="mt-2 text-xs text-gray-300">{momentumBuy.iv_advice}</div>
                    <div className="mt-1 font-mono text-xs text-gray-400">
                      {momentumBuy.ivp == null
                        ? 'IV 百分位不可用，未评级。'
                        : `IVP ${momentumBuy.ivp.toFixed(1)}%（以历史实现波动率估算）`}
                    </div>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    <TickerCard label="RSI(14)" value={momentumBuy.rsi} />
                    <TickerCard
                      label="5d Momentum"
                      value={`${momentumBuy.mom_5d.toFixed(2)}% ${momentumBuy.mom_5d >= 0 ? '↑' : '↓'}`}
                      trend={momentumBuy.mom_5d >= 0 ? 'positive' : 'negative'}
                    />
                    <TickerCard
                      label="MACD"
                      value={momentumBuy.macd_cross === 'bullish' ? 'Bullish cross ✅' : 'Bearish cross ❌'}
                      trend={momentumBuy.macd_cross === 'bullish' ? 'positive' : 'negative'}
                    />
                    <TickerCard
                      label="Volume"
                      value={`${momentumBuy.vol_ratio.toFixed(2)}x avg volume`}
                      trend={momentumBuy.vol_ratio > 1 ? 'positive' : 'neutral'}
                    />
                  </div>

                  <div className="rounded-lg border border-white/[0.08] bg-black/20 p-3">
                    <div className="text-xs uppercase tracking-wide text-gray-400">Recommendation</div>
                    <div className="mt-2 font-mono text-sm text-gray-200">
                      Direction:{' '}
                      {momentumBuy.direction.startsWith('NEUTRAL')
                        ? `STRADDLE (Call $${momentumBuy.call_strike.toFixed(2)} + Put $${momentumBuy.put_strike.toFixed(2)})`
                        : `${momentumBuy.direction === 'PUT' ? 'PUT' : 'CALL'} $${(
                            momentumBuy.direction === 'PUT'
                              ? momentumBuy.put_strike
                              : momentumBuy.call_strike
                          ).toFixed(2)}`}
                    </div>
                    <div className="font-mono text-sm text-gray-200">DTE: {momentumBuy.recommended_dte} days</div>
                    <div className="mt-1 text-xs text-gray-400">{momentumBuy.strike_note}</div>
                    <div className="mt-1 font-mono text-xs text-gray-300">
                      Est. cost: ~${momentumBuy.option_cost_dollar.toFixed(2)} per share / $
                      {(momentumBuy.option_cost_dollar * 100).toFixed(2)} per contract
                    </div>
                    {(momentumBuy.iv_grade.startsWith('C') || momentumBuy.iv_grade.startsWith('D')) && (
                      <div className="mt-2 rounded border border-amber-400/30 bg-amber-400/10 px-2 py-1 text-xs text-amber-100">
                        IV grade C/D — consider waiting for IV to cool, or reduce position size to
                        1-2% portfolio.
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-white/[0.08] bg-black/20 p-3">
                    <div className="mb-2 text-xs uppercase tracking-wide text-gray-400">
                      Entry score breakdown
                    </div>
                    <div className="h-3 overflow-hidden rounded bg-white/[0.06]">
                      <div className="flex h-full">
                        <div
                          className="bg-sky-400"
                          style={{ width: `${clamp01(momentumBuy.momentum_score * 0.6)}%` }}
                        />
                        <div
                          className="bg-emerald-400"
                          style={{ width: `${clamp01(momentumBuy.iv_score * 0.4)}%` }}
                        />
                      </div>
                    </div>
                    <div className="mt-2 font-mono text-xs text-gray-300">
                      Momentum {(momentumBuy.momentum_score * 0.6).toFixed(1)} + IV affordability{' '}
                      {(momentumBuy.iv_score * 0.4).toFixed(1)} = Entry score{' '}
                      {momentumBuy.entry_score.toFixed(1)}/100
                    </div>
                  </div>

                  <div className="rounded-lg border border-white/[0.08] bg-black/20 p-3">
                    <div className="mb-2 text-xs uppercase tracking-wide text-gray-400">
                      Score History
                    </div>
                    <div className="h-[260px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={momentumChartData}>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                          <ReferenceArea y1={70} y2={100} fill="rgba(0,212,170,0.10)" strokeOpacity={0} />
                          <ReferenceArea y1={55} y2={70} fill="rgba(250,204,21,0.08)" strokeOpacity={0} />
                          <ReferenceArea y1={0} y2={55} fill="rgba(255,77,109,0.06)" strokeOpacity={0} />
                          <XAxis dataKey="tsLabel" tick={{ fill: '#6B7280', fontSize: 10 }} />
                          <YAxis domain={[0, 100]} tick={{ fill: '#6B7280', fontSize: 10 }} />
                          <Tooltip
                            contentStyle={{
                              background: '#111318',
                              border: '1px solid rgba(255,255,255,0.1)',
                              borderRadius: 8,
                              fontFamily: 'JetBrains Mono',
                              fontSize: 12,
                            }}
                          />
                          {momentumChartData
                            .map((d) => d.flip && d.tsLabel)
                            .filter(Boolean)
                            .map((x) => (
                              <ReferenceLine
                                key={`flip-${x}`}
                                x={x as string}
                                stroke="#9ca3af"
                                strokeDasharray="3 3"
                                label={{ value: 'Signal flip', fill: '#9ca3af', fontSize: 10 }}
                              />
                            ))}
                          <Line
                            type="monotone"
                            dataKey="entry_score"
                            stroke="#f8fafc"
                            strokeWidth={2.5}
                            name="Entry score"
                            dot={(props) => {
                              const payload = props.payload as (typeof momentumChartData)[number]
                              const dir = String(payload?.direction || '')
                              const fill = dir.includes('CALL')
                                ? '#00D4AA'
                                : dir.includes('PUT')
                                  ? '#FF4D6D'
                                  : '#9CA3AF'
                              return <circle cx={props.cx} cy={props.cy} r={3.5} fill={fill} />
                            }}
                          />
                          <Line
                            type="monotone"
                            dataKey="momentum_score"
                            stroke="#00D4AA"
                            strokeWidth={1.6}
                            dot={false}
                            name="Momentum"
                          />
                          <Line
                            type="monotone"
                            dataKey="iv_score"
                            stroke="#fb923c"
                            strokeWidth={1.6}
                            dot={false}
                            name="IV affordability"
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="mt-4 h-[200px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={momentumChartData}>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                          <XAxis dataKey="tsLabel" tick={{ fill: '#6B7280', fontSize: 10 }} />
                          <YAxis yAxisId="left" domain={[0, 100]} tick={{ fill: '#6B7280', fontSize: 10 }} />
                          <YAxis
                            yAxisId="right"
                            orientation="right"
                            domain={[0, 100]}
                            tick={{ fill: '#6B7280', fontSize: 10 }}
                          />
                          <Tooltip
                            contentStyle={{
                              background: '#111318',
                              border: '1px solid rgba(255,255,255,0.1)',
                              borderRadius: 8,
                              fontFamily: 'JetBrains Mono',
                              fontSize: 12,
                            }}
                          />
                          <ReferenceLine yAxisId="left" y={75} stroke="#f59e0b" strokeDasharray="3 3" />
                          <ReferenceLine yAxisId="left" y={30} stroke="#94a3b8" strokeDasharray="3 3" />
                          <ReferenceLine yAxisId="right" y={70} stroke="#fb923c" strokeDasharray="3 3" />
                          <Line
                            yAxisId="left"
                            type="monotone"
                            dataKey="rsi"
                            stroke="#22d3ee"
                            strokeWidth={2}
                            dot={false}
                            name="RSI"
                          />
                          <Line
                            yAxisId="right"
                            type="monotone"
                            dataKey="ivp"
                            stroke="#fb923c"
                            strokeWidth={2}
                            dot={false}
                            name="IVP"
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-sm text-gray-400">Momentum analysis unavailable for this ticker.</div>
              )}
            </div>
          )}
        </div>
      )}

      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSave={onSaveSettings}
      />
    </div>
  )
}

function BarRow({ label, value, color }: { label: string; value: number; color: string }) {
  const width = Math.max(0, Math.min(100, value * 2.5))
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs text-gray-300">
        <span>{label}</span>
        <span className="font-mono">{value.toFixed(2)}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded bg-white/[0.06]">
        <div className={`h-full ${color}`} style={{ width: `${width}%` }} />
      </div>
    </div>
  )
}
