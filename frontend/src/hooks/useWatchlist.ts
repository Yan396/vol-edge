import { useCallback, useEffect, useState } from 'react'
import * as api from '../api'

export interface UseWatchlistReturn {
  tickers: string[]
  loading: boolean
  error: string | null
  addTicker: (t: string) => Promise<void>
  removeTicker: (t: string) => Promise<void>
  saveTickers: (tickers: string[]) => Promise<void>
  refresh: () => Promise<void>
}

export function useWatchlist(): UseWatchlistReturn {
  const [tickers, setTickers] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await api.getWatchlistApi()
      setTickers(list)
    } catch (e) {
      setError('Could not load watchlist')
      console.error(e)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const addTicker = useCallback(async (t: string) => {
    setLoading(true)
    setError(null)
    try {
      const list = await api.addTickerApi(t.trim().toUpperCase())
      setTickers(list)
    } catch (e) {
      setError('Could not add ticker')
      console.error(e)
      throw e
    } finally {
      setLoading(false)
    }
  }, [])

  const removeTicker = useCallback(async (t: string) => {
    setLoading(true)
    setError(null)
    try {
      const list = await api.removeTickerApi(t)
      setTickers(list)
    } catch (e) {
      setError('Could not remove ticker')
      console.error(e)
      throw e
    } finally {
      setLoading(false)
    }
  }, [])

  const saveTickers = useCallback(async (list: string[]) => {
    setLoading(true)
    setError(null)
    try {
      const saved = await api.saveWatchlistApi(list.map((x) => x.toUpperCase()))
      setTickers(saved)
    } catch (e) {
      setError('Could not save watchlist')
      console.error(e)
      throw e
    } finally {
      setLoading(false)
    }
  }, [])

  return { tickers, loading, error, addTicker, removeTicker, saveTickers, refresh }
}
