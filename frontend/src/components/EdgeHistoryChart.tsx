import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

export type EdgePt = {
  scanned_at: string
  net_edge: number | null
}

export function EdgeHistoryChart({
  points,
  sellThreshold,
  buyThreshold,
}: {
  points: EdgePt[]
  sellThreshold: number
  buyThreshold: number
}) {
  if (!points.length) {
    return (
      <div className="flex h-[220px] items-center justify-center rounded-lg border border-white/[0.08] bg-card text-sm text-gray-500">
        No history
      </div>
    )
  }
  const data = points.map((p, i) => ({
    idx: i + 1,
    label:
      p.scanned_at && !Number.isNaN(Date.parse(p.scanned_at))
        ? new Date(p.scanned_at).toLocaleString(undefined, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : `#${i + 1}`,
    net_edge: p.net_edge ?? 0,
    fill:
      (p.net_edge ?? 0) >= sellThreshold
        ? '#FF4D6D'
        : (p.net_edge ?? 0) <= buyThreshold
          ? '#00D4AA'
          : '#6B7280',
  }))

  return (
    <div className="h-[220px] w-full rounded-lg border border-white/[0.08] bg-card p-3">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
          <XAxis dataKey="label" tick={{ fill: '#6B7280', fontSize: 9 }} />
          <YAxis
            tick={{ fill: '#6B7280', fontSize: 10 }}
            tickFormatter={(v) => `${v}%`}
            width={42}
          />
          <Tooltip
            cursor={{ fill: 'rgba(255,255,255,0.04)' }}
            contentStyle={{
              background: '#111318',
              border: '1px solid rgba(255,255,255,0.1)',
              borderRadius: 8,
              fontSize: 12,
              fontFamily: 'JetBrains Mono',
            }}
          />
          <ReferenceLine y={sellThreshold} stroke="#FF4D6D" strokeDasharray="4 4" />
          <ReferenceLine y={buyThreshold} stroke="#00D4AA" strokeDasharray="4 4" />
          <ReferenceLine y={0} stroke="rgba(255,255,255,0.15)" />
          <Bar dataKey="net_edge" radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((e, i) => (
              <Cell key={i} fill={e.fill} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
