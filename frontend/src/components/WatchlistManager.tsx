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

  const submit = async () => {
    const raw = input.trim().toUpperCase()
    setErr(null)
    if (!raw) return
    if (!TICKER_RE.test(raw)) {
      setErr('Use a valid symbol, for example NVDA or BRK.B')
      return
    }
    try {
      await onAdd(raw)
      setInput('')
    } catch {
      setErr('Add failed — please try again in a moment')
    }
  }

  const remove = async (ticker: string) => {
    setErr(null)
    try {
      await onRemove(ticker)
    } catch {
      setErr('Remove failed — please try again in a moment')
    }
  }

  return (
    <div className="space-y-3">
      <label className="block text-xs font-medium uppercase tracking-wide text-gray-500">
        Watchlist
      </label>
      {isStaticDataMode && (
        <div className="rounded-lg border border-sky-400/20 bg-sky-400/[0.06] px-3 py-2 text-xs leading-5 text-sky-100/80">
          <p>
            Cloud watchlist: add or remove symbols directly. Changes sync across devices and enter the next cloud scan.
            New symbols show <span className="font-mono text-sky-200">NO DATA</span> while the
            first scan is pending.
          </p>
        </div>
      )}
      <div className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void submit()
            }
          }}
          placeholder="NVDA"
          disabled={loading}
          className="flex-1 rounded-lg border border-white/[0.12] bg-black/30 px-3 py-2 font-mono text-sm outline-none ring-accent/30 focus:ring-2"
        />
        <button
          type="button"
          disabled={loading}
          onClick={() => void submit()}
          className="rounded-lg border border-accent/40 bg-accent/10 px-4 py-2 font-mono text-xs font-semibold uppercase text-accent hover:bg-accent/20 disabled:opacity-40"
        >
          Add
        </button>
      </div>
      {err && <p className="text-xs text-sell">{err}</p>}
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
              aria-label={`Remove ${t}`}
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
