import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

export type VolRow = {
  date: string
  atm_iv: number | null
  garch_rv: number | null
}

export function VolChart({ data }: { data: VolRow[] }) {
  if (!data.length) {
    return (
      <div className="flex h-[280px] items-center justify-center rounded-lg border border-white/[0.08] bg-card text-sm text-gray-500">
        No series data
      </div>
    )
  }
  return (
    <div className="h-[280px] w-full rounded-lg border border-white/[0.08] bg-card p-3">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="fillIv" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FF4D6D" stopOpacity={0.35} />
              <stop offset="100%" stopColor="#FF4D6D" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="fillGarch" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#60a5fa" stopOpacity={0.35} />
              <stop offset="100%" stopColor="#60a5fa" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
          <XAxis
            dataKey="date"
            tick={{ fill: '#6B7280', fontSize: 10, fontFamily: 'JetBrains Mono' }}
            tickMargin={6}
            minTickGap={24}
          />
          <YAxis
            tick={{ fill: '#6B7280', fontSize: 10, fontFamily: 'JetBrains Mono' }}
            domain={['auto', 'auto']}
            tickFormatter={(v) => `${v}%`}
            width={44}
          />
          <Tooltip
            contentStyle={{
              background: '#111318',
              border: '1px solid rgba(255,255,255,0.1)',
              borderRadius: 8,
              fontFamily: 'JetBrains Mono',
              fontSize: 12,
            }}
            labelStyle={{ color: '#9ca3af' }}
            formatter={(val: number, name: string) => [`${val.toFixed(2)}%`, name]}
          />
          <Legend wrapperStyle={{ fontSize: 11, fontFamily: 'JetBrains Mono' }} />
          <Area
            type="monotone"
            dataKey="atm_iv"
            stroke="none"
            legendType="none"
            fill="url(#fillIv)"
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="garch_rv"
            stroke="none"
            legendType="none"
            fill="url(#fillGarch)"
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="atm_iv"
            name="ATM IV"
            stroke="#FF4D6D"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="garch_rv"
            name="GARCH RV"
            stroke="#60a5fa"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
