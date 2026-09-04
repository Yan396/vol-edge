import { X } from 'lucide-react'
import { useState } from 'react'
import {
  clearCloudAdminKey,
  CloudAdminKeyRequiredError,
  getCloudAdminKey,
  isStaticDataMode,
  verifyCloudAdminKey,
} from '../api'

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
  const [adminKey, setAdminKey] = useState('')
  const [unlocked, setUnlocked] = useState(() => !isStaticDataMode || Boolean(getCloudAdminKey()))
  const [unlocking, setUnlocking] = useState(false)

  const unlock = async () => {
    setErr(null)
    setUnlocking(true)
    try {
      const ok = await verifyCloudAdminKey(adminKey)
      if (!ok) {
        setErr('Management key is incorrect')
        return
      }
      setUnlocked(true)
      setAdminKey('')
    } catch {
      setErr('Could not verify management key')
    } finally {
      setUnlocking(false)
    }
  }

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
    } catch (error) {
      if (error instanceof CloudAdminKeyRequiredError) {
        setUnlocked(false)
        setErr('Unlock cloud editing first')
      } else {
        setErr('Add failed')
      }
    }
  }

  const remove = async (ticker: string) => {
    setErr(null)
    try {
      await onRemove(ticker)
    } catch (error) {
      if (error instanceof CloudAdminKeyRequiredError) {
        setUnlocked(false)
        setErr('Unlock cloud editing first')
      } else {
        setErr('Remove failed')
      }
    }
  }

  return (
    <div className="space-y-3">
      <label className="block text-xs font-medium uppercase tracking-wide text-gray-500">
        Watchlist
      </label>
      {isStaticDataMode && (
        <div className="space-y-2 rounded-lg border border-sky-400/20 bg-sky-400/[0.06] px-3 py-2 text-xs leading-5 text-sky-100/80">
          <p>
            Cloud watchlist: changes sync across devices and enter the next cloud scan.
            New symbols show <span className="font-mono text-sky-200">NO DATA</span> while the
            first scan is pending.
          </p>
          {unlocked ? (
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-emerald-300">Cloud editing unlocked</span>
              <button
                type="button"
                className="rounded border border-white/10 px-2 py-0.5 text-gray-300 hover:bg-white/5"
                onClick={() => {
                  clearCloudAdminKey()
                  setUnlocked(false)
                }}
              >
                Lock
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <input
                type="password"
                value={adminKey}
                onChange={(event) => setAdminKey(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void unlock()
                  }
                }}
                placeholder="Management key"
                autoComplete="current-password"
                className="min-w-0 flex-1 rounded border border-white/10 bg-black/30 px-2 py-1 font-mono text-xs outline-none ring-accent/30 focus:ring-2"
              />
              <button
                type="button"
                disabled={!adminKey.trim() || unlocking}
                onClick={() => void unlock()}
                className="rounded border border-sky-300/30 px-3 py-1 font-mono text-sky-200 hover:bg-sky-300/10 disabled:opacity-40"
              >
                {unlocking ? 'Checking…' : 'Unlock'}
              </button>
            </div>
          )}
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
          disabled={loading || !unlocked}
          className="flex-1 rounded-lg border border-white/[0.12] bg-black/30 px-3 py-2 font-mono text-sm outline-none ring-accent/30 focus:ring-2"
        />
        <button
          type="button"
          disabled={loading || !unlocked}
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
              disabled={loading || !unlocked}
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
