import { X } from 'lucide-react'
import { useState } from 'react'
import { isStaticDataMode } from '../api'

const TICKER_RE = /^[A-Z][A-Z0-9.-]{0,9}$/

export function WatchlistManager({
  tickers,
  loading,
  onAdd,
  onRemove,
}: {
  tickers: string[]
  loading: boolean
  onAdd: (t: string) => Promise<void>
  onRemove: (t: string) => Promise<void>
}) {
  const [input, setInput] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const submit = async () => {
    const raw = input.trim().toUpperCase()
    setErr(null)
    setNotice(null)
    if (!raw) return
    if (!TICKER_RE.test(raw)) {
      setErr('请输入有效代码，例如 NVDA 或 BRK.B')
      return
    }
    try {
      await onAdd(raw)
      setInput('')
      setNotice(`${raw} 已加入，下一轮云端扫描后会显示数据`)
    } catch {
      setErr('添加失败，请稍后再试')
    }
  }

  const remove = async (ticker: string) => {
    setErr(null)
    setNotice(null)
    try {
      await onRemove(ticker)
      setNotice(`${ticker} 已移出监控`)
    } catch {
      setErr('移除失败，请稍后再试')
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor="watchlist-symbol"
          className="block text-xs font-medium uppercase tracking-wide text-gray-400"
        >
          监控股票
        </label>
        {isStaticDataMode && (
          <span className="rounded-full border border-emerald-400/20 bg-emerald-400/[0.08] px-2.5 py-1 font-mono text-[10px] text-emerald-200">
            无需口令 · 自动同步
          </span>
        )}
      </div>
      {isStaticDataMode && (
        <p className="text-xs leading-5 text-gray-400">
          直接输入股票代码即可添加；新代码会在下一轮云端扫描后出现数据。
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="watchlist-symbol"
          value={input}
          onChange={(e) => setInput(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void submit()
            }
          }}
          placeholder="输入代码，例如 NVDA"
          disabled={loading}
          className="min-w-0 flex-1 rounded-lg border border-white/[0.12] bg-black/30 px-3 py-2.5 font-mono text-sm uppercase outline-none ring-accent/30 focus:ring-2"
        />
        <button
          type="button"
          disabled={loading}
          onClick={() => void submit()}
          className="rounded-lg border border-accent/40 bg-accent/10 px-5 py-2.5 font-mono text-xs font-semibold text-accent hover:bg-accent/20 disabled:opacity-40"
        >
          {loading ? '保存中…' : '添加股票'}
        </button>
      </div>
      {err && <p className="text-xs text-sell">{err}</p>}
      {notice && <p className="text-xs text-emerald-300">{notice}</p>}
      <div className="flex flex-wrap gap-2">
        {tickers.map((t) => (
          <span
            key={t}
            className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 font-mono text-xs text-gray-200"
          >
            {t}
            <button
              type="button"
              disabled={loading}
              aria-label={`移除 ${t}`}
              onClick={() => void remove(t)}
              className="rounded-full p-0.5 hover:bg-white/10 disabled:opacity-40"
            >
              <X className="h-3.5 w-3.5 text-gray-400" />
            </button>
          </span>
        ))}
      </div>
    </div>
  )
}
