import { useCallback, useEffect, useRef, useState } from 'react'
import type { VolSignal } from '../types'
import * as api from '../api'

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
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [refreshIntervalMs, setRefreshIntervalMs] = useState(300000)
  const [connectionError, setConnectionError] = useState<string | null>(null)
  const [marketOpen, setMarketOpen] = useState<boolean | null>(null)
  const [isStale, setIsStale] = useState(true)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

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
      const scanTime = Date.parse(parsed.scanned_at)
      const savedTime = Date.parse(parsed.savedAt || '')
      const freshnessTime = Number.isFinite(scanTime) ? scanTime : savedTime
      const ageMinutes =
        Number.isFinite(freshnessTime) ? (Date.now() - freshnessTime) / 60000 : Infinity
      setSignals(parsed.signals)
      setLastScanned(parsed.scanned_at)
      setVixBaseline(parsed.vix_baseline ?? 0)
      setIsStale(ageMinutes > 30)
    } catch {
      /* ignore parse errors */
    }
  }, [])

  const clearConnectionError = useCallback(() => setConnectionError(null), [])

  const loadCached = useCallback(async () => {
    try {
      const data = await api.fetchCachedScan()
      setSignals(data.signals as VolSignal[])
      setLastScanned(data.scanned_at || null)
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
      setConnectionError('Backend unreachable — showing empty state until connection returns.')
    }
  }, [])

  const runScan = useCallback(async (tickers?: string[]) => {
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
      setLastScanned(data.scanned_at || null)
      setVixBaseline(data.vix_baseline ?? 0)
      setIsStale(Boolean((data as { is_stale?: boolean }).is_stale))
      if (typeof data.market_open === 'boolean') setMarketOpen(data.market_open)
      saveScanToStorage({
        signals: nextSignals,
        scanned_at: data.scanned_at,
        vix_baseline: data.vix_baseline ?? 0,
      })
    } catch {
      setConnectionError('Scan failed — check that the API is running on port 8000.')
      try {
        const data = await api.fetchCachedScan()
        if (data.signals?.length) {
          setSignals(data.signals as VolSignal[])
          setLastScanned(data.scanned_at || null)
          setVixBaseline(data.vix_baseline ?? 0)
          setIsStale(Boolean((data as { is_stale?: boolean }).is_stale))
          if (typeof data.market_open === 'boolean') setMarketOpen(data.market_open)
        }
      } catch {
        /* ignore */
      }
    } finally {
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
      void refreshMarketStatus()
    }, 60000)
    return () => clearInterval(statusTimer)
  }, [refreshMarketStatus])

  useEffect(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (!autoRefresh || refreshIntervalMs <= 0) return
    timerRef.current = setInterval(() => {
      void runScan()
    }, refreshIntervalMs)
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [autoRefresh, refreshIntervalMs, runScan])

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
    isStale,
    restoreFromStorage,
    retryTicker,
  }
}
