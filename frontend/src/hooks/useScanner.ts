import { useCallback, useEffect, useRef, useState } from 'react'
import type { VolSignal } from '../types'
import * as api from '../api'
import { isSnapshotStale, normalizeScanTimestamp } from '../scanFreshness'

export interface UseScannerReturn {
  signals: VolSignal[]
  isLoading: boolean
  lastScanned: string | null
  vixBaseline: number
  runScan: (tickers?: string[]) => Promise<void>
  scanSingle: (ticker: string) => Promise<VolSignal>
  loadCached: () => Promise<void>
  autoRefresh: boolean
  setAutoRefresh: (v: boolean) => void
  refreshIntervalMs: number
  setRefreshIntervalMs: (v: number) => void
  connectionError: string | null
  clearConnectionError: () => void
  marketOpen: boolean | null
  refreshMarketStatus: () => Promise<void>
  isStale: boolean
  restoreFromStorage: () => void
  retryTicker: (ticker: string) => Promise<void>
}

const STORAGE_KEY = 'vol_edge_scan_cache'

export function useScanner(): UseScannerReturn {
  const [signals, setSignals] = useState<VolSignal[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [lastScanned, setLastScanned] = useState<string | null>(null)
  const [vixBaseline, setVixBaseline] = useState(0)
  const [autoRefresh, setAutoRefresh] = useState(api.isStaticDataMode)
  const [refreshIntervalMs, setRefreshIntervalMs] = useState(api.isStaticDataMode ? 60000 : 300000)
  const [connectionError, setConnectionError] = useState<string | null>(null)
  const [marketOpen, setMarketOpen] = useState<boolean | null>(null)
  const [isStale, setIsStale] = useState(true)
  const [clock, setClock] = useState(Date.now())
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const requestInFlight = useRef(false)

  const saveScanToStorage = useCallback((result: {
    signals: VolSignal[]
    scanned_at: string
    vix_baseline: number
  }) => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          ...result,
          savedAt: new Date().toISOString(),
        }),
      )
    } catch {
      /* ignore storage errors */
    }
  }, [])

  const restoreFromStorage = useCallback(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as {
        signals?: VolSignal[]
        scanned_at?: string
        vix_baseline?: number
        savedAt?: string
      }
      if (!parsed.signals || !parsed.scanned_at) return
      setSignals(parsed.signals)
      setLastScanned(normalizeScanTimestamp(parsed.scanned_at))
      setVixBaseline(parsed.vix_baseline ?? 0)
      setIsStale(isSnapshotStale(parsed.scanned_at))
    } catch {
      /* ignore parse errors */
    }
  }, [])

  const clearConnectionError = useCallback(() => setConnectionError(null), [])

  const loadCached = useCallback(async () => {
    if (requestInFlight.current) return
    requestInFlight.current = true
    try {
      const data = await api.fetchCachedScan()
      setSignals(data.signals as VolSignal[])
      setLastScanned(normalizeScanTimestamp(data.scanned_at) || null)
      setVixBaseline(data.vix_baseline ?? 0)
      setIsStale(Boolean((data as { is_stale?: boolean }).is_stale))
      if (typeof data.market_open === 'boolean') setMarketOpen(data.market_open)
      saveScanToStorage({
        signals: data.signals as VolSignal[],
        scanned_at: data.scanned_at,
        vix_baseline: data.vix_baseline ?? 0,
      })
      setConnectionError(null)
    } catch {
      setConnectionError('数据更新暂时失败，正在重试；请留意最后成功扫描时间。')
    } finally {
      requestInFlight.current = false
    }
  }, [])

  const runScan = useCallback(async (tickers?: string[]) => {
    if (requestInFlight.current) return
    requestInFlight.current = true
    setIsLoading(true)
    setConnectionError(null)
    try {
      const data = await api.runFullScan(tickers)
      let nextSignals = data.signals as VolSignal[]
      const failed = nextSignals.filter((s) => s.signal === 'NO_DATA').map((s) => s.ticker)
      if (failed.length > 0) {
        await new Promise((r) => setTimeout(r, 3000))
        for (const t of failed) {
          try {
            const fresh = await api.fetchTicker(t)
            nextSignals = nextSignals.map((row) => (row.ticker === t ? fresh : row))
          } catch {
            /* keep original NO_DATA row */
          }
        }
      }
      setSignals(nextSignals)
      setLastScanned(normalizeScanTimestamp(data.scanned_at) || null)
      setVixBaseline(data.vix_baseline ?? 0)
      setIsStale(Boolean((data as { is_stale?: boolean }).is_stale))
      if (typeof data.market_open === 'boolean') setMarketOpen(data.market_open)
      saveScanToStorage({
        signals: nextSignals,
        scanned_at: data.scanned_at,
        vix_baseline: data.vix_baseline ?? 0,
      })
    } catch {
      setConnectionError('更新失败，尚未收到新的扫描结果；请留意最后成功扫描时间。')
      try {
        const data = await api.fetchCachedScan()
        if (data.signals?.length) {
          setSignals(data.signals as VolSignal[])
          setLastScanned(normalizeScanTimestamp(data.scanned_at) || null)
          setVixBaseline(data.vix_baseline ?? 0)
          setIsStale(Boolean((data as { is_stale?: boolean }).is_stale))
          if (typeof data.market_open === 'boolean') setMarketOpen(data.market_open)
        }
      } catch {
        /* ignore */
      }
    } finally {
      requestInFlight.current = false
      setIsLoading(false)
    }
  }, [])

  const refreshMarketStatus = useCallback(async () => {
    try {
      const s = await api.getMarketStatusApi()
      setMarketOpen(Boolean(s.market_open))
    } catch {
      /* ignore */
    }
  }, [])

  const scanSingle = useCallback(async (ticker: string) => {
    const s = await api.fetchTicker(ticker)
    return s
  }, [])

  const retryTicker = useCallback(async (ticker: string) => {
    try {
      const fresh = await api.fetchTicker(ticker)
      setSignals((prev) => prev.map((row) => (row.ticker === ticker ? fresh : row)))
      setConnectionError(null)
    } catch {
      setConnectionError(`Retry failed for ${ticker}`)
    }
  }, [])

  useEffect(() => {
    restoreFromStorage()
    void loadCached()
    void refreshMarketStatus()
  }, [loadCached, refreshMarketStatus, restoreFromStorage])

  useEffect(() => {
    const statusTimer = setInterval(() => {
      setClock(Date.now())
      void refreshMarketStatus()
    }, 30000)
    return () => clearInterval(statusTimer)
  }, [refreshMarketStatus])

  useEffect(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (!autoRefresh || refreshIntervalMs <= 0) return
    timerRef.current = setInterval(() => {
      if (api.isStaticDataMode) void loadCached()
      else void runScan()
    }, refreshIntervalMs)
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [autoRefresh, refreshIntervalMs, runScan, loadCached])

  useEffect(() => {
    if (!api.isStaticDataMode) return
    const refresh = () => {
      setClock(Date.now())
      void refreshMarketStatus()
      void loadCached()
    }
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
    }
  }, [loadCached, refreshMarketStatus])

  return {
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
    isStale: isStale || isSnapshotStale(lastScanned, clock),
    restoreFromStorage,
    retryTicker,
  }
}
