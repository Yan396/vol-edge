import { useEffect, useState } from 'react'
import { useAnimatedNumber } from '../hooks/useAnimatedNumber'

export function TickerCard({
  label,
  value,
  unit = '',
  trend = 'neutral',
  sub,
}: {
  label: string
  value: number | string | null | undefined
  unit?: string
  trend?: 'positive' | 'negative' | 'neutral'
  sub?: React.ReactNode
}) {
  const numeric = typeof value === 'number' ? value : NaN
  const animated = useAnimatedNumber(Number.isFinite(numeric) ? numeric : 0, 2)
  const display =
    typeof value === 'string'
      ? value + (unit ? ` ${unit}` : '')
      : Number.isFinite(numeric)
        ? `${animated}${unit ? ` ${unit}` : ''}`
        : '—'

  const [pulse, setPulse] = useState(false)
  useEffect(() => {
    setPulse(true)
    const t = setTimeout(() => setPulse(false), 600)
    return () => clearTimeout(t)
  }, [value])

  const border =
    trend === 'positive'
      ? 'border-buy/25'
      : trend === 'negative'
        ? 'border-sell/25'
        : 'border-white/[0.08]'

  return (
    <div
      className={`rounded-lg border bg-card px-3 py-2.5 ${border} ${pulse ? 'pulse-metric' : ''}`}
    >
      <div className="text-[11px] font-medium uppercase tracking-wider text-gray-500">{label}</div>
      <div className="mt-1 font-mono text-lg font-semibold text-gray-100">{display}</div>
      {sub && <div className="mt-1 text-[11px] text-gray-500">{sub}</div>}
    </div>
  )
}
