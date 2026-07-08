import { X } from 'lucide-react'
import { useState } from 'react'

const TICKER_RE = /^[A-Z]{1,5}$/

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
      setErr('Use 1–5 letters A–Z')
      return
    }
    try {
      await onAdd(raw)
      setInput('')
    } catch {
      setErr('Add failed')
    }
  }

  return (
    <div className="space-y-3">
      <label className="block text-xs font-medium uppercase tracking-wide text-gray-500">
        Watchlist
      </label>
      <div className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submit()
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
              onClick={() => void onRemove(t)}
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
