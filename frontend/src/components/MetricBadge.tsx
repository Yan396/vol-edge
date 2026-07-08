import type { VolSignal } from '../types'

const label: Record<string, string> = {
  SELL_VOL: 'SELL VOL',
  BUY_VOL: 'BUY VOL',
  NEUTRAL: 'NEUTRAL',
  NO_DATA: 'NO DATA',
}

export function MetricBadge({
  signal,
  earningsFlag,
  ivSource,
}: {
  signal: string
  earningsFlag?: boolean
  ivSource?: string
}) {
  const normalized = signal === 'NO DATA' ? 'NO_DATA' : signal
  let bg = 'bg-muted/20 text-muted border-muted/40'
  if (normalized === 'SELL_VOL') bg = 'bg-sell/15 text-sell border-sell/40'
  if (normalized === 'BUY_VOL') bg = 'bg-buy/15 text-buy border-buy/40'
  if (normalized === 'NEUTRAL') bg = 'bg-gray-700/40 text-gray-300 border-gray-600/50'

  const text = label[normalized] ?? normalized.replace(/_/g, ' ')

  return (
    <div className="inline-flex items-center gap-1.5">
      <span
        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide ${bg}`}
      >
        {text}
      </span>
      {earningsFlag && (
        <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-300">
          ERN
        </span>
      )}
      {ivSource === 'yfinance' && (
        <span title="Implied vol from yfinance" className="text-[10px] text-gray-500">
          [yf]
        </span>
      )}
    </div>
  )
}

export function earningsPill(days: number | null | undefined) {
  if (days == null || Number.isNaN(days)) return null
  return (
    <span className="rounded-full border border-orange-500/35 bg-orange-500/10 px-2 py-0.5 font-mono text-[10px] text-orange-200">
      ERN {days}d
    </span>
  )
}

export function IvSourceBadge({ src }: { src: VolSignal['iv_source'] }) {
  const s = src === 'ibkr' ? 'IBKR' : src === 'error' ? 'IV err' : 'yfinance'
  const cls =
    src === 'ibkr'
      ? 'border-accent/40 text-accent'
      : src === 'error'
        ? 'border-sell/40 text-sell'
        : 'border-gray-500/40 text-gray-400'
  return (
    <span className={`rounded border px-2 py-0.5 font-mono text-[10px] ${cls}`}>{s}</span>
  )
}
