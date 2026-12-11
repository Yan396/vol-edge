import { ArrowDown, ArrowUp, Clock3, RefreshCw, Settings } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { VolSignal } from '../types'
import { isStaticDataMode } from '../api'
import { ColumnTooltipTrigger } from './ColumnTooltip'
import type { ColumnTooltipId } from './columnTooltips'
import { MetricBadge, earningsPill } from './MetricBadge'
import { formatScanTime } from '../scanFreshness'

type SortKey = keyof VolSignal | 'none'

function missingData(row: VolSignal) {
  if (!row.timestamp) return '等待扫描或行情不可用'
  return [
    !(row.price > 0) && '标的价格缺失',
    !(row.atm_iv != null && row.atm_iv > 0) && '无有效平值期权报价',
    !(row.garch_rv != null && row.garch_rv > 0) && 'GARCH 预测不可用',
    row.atm_iv != null && row.ivp == null && 'IV 百分位不可用',
  ].filter(Boolean).join('；')
}

export function ScannerTable({
  signals,
  isLoading,
  lastScanned,
  vixBaseline,
  onRunScan,
  onOpenSettings,
  onSelectTicker,
  onOpenEarningsPlay,
  onRetryTicker,
  autoRefresh,
  onAutoRefresh,
  refreshIntervalMs,
  onRefreshIntervalMs,
  emptyWatchlist,
  waitingForFreshData,
}: {
  signals: VolSignal[]
  isLoading: boolean
  lastScanned: string | null
  vixBaseline: number
  onRunScan: () => void
  onOpenSettings: () => void
  onSelectTicker: (t: string) => void
  onOpenEarningsPlay: (t: string) => void
  onRetryTicker: (t: string) => void
  autoRefresh: boolean
  onAutoRefresh: (v: boolean) => void
  refreshIntervalMs: number
  onRefreshIntervalMs: (v: number) => void
  emptyWatchlist: boolean
  waitingForFreshData: boolean
}) {
  const [sortKey, setSortKey] = useState<SortKey>('net_edge')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const minsAgo =
    lastScanned && !Number.isNaN(Date.parse(lastScanned))
      ? Math.max(0, Math.floor((Date.now() - Date.parse(lastScanned)) / 60000))
      : null

  const sorted = useMemo(() => {
    const copy = [...signals]
    const key = sortKey === 'none' ? 'ticker' : sortKey
    copy.sort((a, b) => {
      const va = a[key as keyof VolSignal]
      const vb = b[key as keyof VolSignal]
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortDir === 'asc' ? va - vb : vb - va
      }
      const sa = String(va ?? '')
      const sb = String(vb ?? '')
      return sortDir === 'asc' ? sa.localeCompare(sb) : sb.localeCompare(sa)
    })
    return copy
  }, [signals, sortKey, sortDir])

  const toggleSort = (k: SortKey) => {
    if (sortKey !== k) {
      setSortKey(k)
      setSortDir(k === 'ticker' ? 'asc' : 'desc')
    } else {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    }
  }

  if (emptyWatchlist) {
    return (
      <div className="rounded-xl border border-dashed border-white/[0.12] bg-card p-12 text-center">
        <p className="font-sans text-gray-300">Your watchlist is empty.</p>
        <p className="mt-2 text-sm text-gray-500">Open settings to add tickers.</p>
        <button
          type="button"
          onClick={onOpenSettings}
          className="mt-6 inline-flex items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-4 py-2 font-mono text-sm text-accent hover:bg-accent/20"
        >
          <Settings className="h-4 w-4" />
          Manage watchlist
        </button>
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b0d11]/80">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-3">
        <div>
          <h1 className="font-sans text-lg font-semibold tracking-tight text-white">
            Volatility edge scanner
          </h1>
          <p className="mt-0.5 font-mono text-[11px] text-gray-500">
            VIX baseline (dynamic):{' '}
            <span className="text-accent">{waitingForFreshData ? '—' : `${vixBaseline.toFixed(2)}%`}</span>
            <span className="ml-3 text-gray-600">
              Last scan:{' '}
              {lastScanned ? `${formatScanTime(lastScanned)} · ${minsAgo ?? 0}分钟前` : '—'}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-gray-400">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => onAutoRefresh(e.target.checked)}
            />
            {isStaticDataMode ? '自动同步' : 'Auto'}
          </label>
          <select
            value={refreshIntervalMs}
            onChange={(e) => onRefreshIntervalMs(Number(e.target.value))}
            className="rounded border border-white/[0.1] bg-black/40 px-2 py-1 font-mono text-xs text-gray-200"
          >
            <option value={60000}>1 min</option>
            <option value={300000}>5 min</option>
            <option value={900000}>15 min</option>
          </select>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] px-3 py-1.5 font-mono text-xs text-gray-200 hover:bg-white/[0.04]"
          >
            <Settings className="h-3.5 w-3.5" />
            提醒设置
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={onRunScan}
            title={
              isStaticDataMode
                ? 'Refresh the latest published cloud snapshot'
                : 'Run a new scan now'
            }
            className="inline-flex items-center gap-2 rounded-lg border border-accent/40 bg-accent/15 px-4 py-1.5 font-mono text-xs font-semibold uppercase text-accent hover:bg-accent/25 disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            {isStaticDataMode ? '刷新数据' : '开始扫描'}
          </button>
        </div>
      </div>

      {waitingForFreshData && <div className="px-4 py-10 text-center text-sm text-amber-100" role="status">等待新扫描结果；更新后自动显示。</div>}

      {!waitingForFreshData && <div className="divide-y divide-white/[0.06] md:hidden">
        {sorted.map((row, i) => (
          <MobileRowCard
            key={row.ticker + i}
            row={row}
            index={i}
            isLoading={isLoading}
            onSelect={() => onSelectTicker(row.ticker)}
            onEarningsPlay={() => onOpenEarningsPlay(row.ticker)}
            onRetry={() => onRetryTicker(row.ticker)}
          />
        ))}
      </div>}

      {!waitingForFreshData && <div className="hidden overflow-x-auto md:block" aria-label="完整指标表，窄窗口可横向滚动">
        <table className="w-full min-w-[1320px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-wide text-gray-500">
              <Th columnId="ticker" k="ticker" label="Ticker" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
              <Th columnId="price" k="price" label="Price" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
              <Th
                columnId="atm_iv"
                k="atm_iv"
                label="ATM IV"
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={toggleSort}
                extraIcon={
                  <span title="Options IV snapshot timestamp (hover row value clock)">
                    <Clock3 className="h-3 w-3 text-gray-500" />
                  </span>
                }
              />
              <Th columnId="ivr" k="ivr" label="IVR" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
              <Th columnId="ivp" k="ivp" label="IVP" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
              <Th
                columnId="momentum_score"
                k="momentum_score"
                label="MOM"
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={toggleSort}
              />
              <ThStatic columnId="iv_grade" label="IV$" className="px-3 py-2" />
              <Th
                columnId="garch_rv"
                k="garch_rv"
                label="GARCH RV"
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={toggleSort}
              />
              <Th
                columnId="spread_iv_rv"
                k="spread_iv_rv"
                label="IV−RV"
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={toggleSort}
              />
              <Th
                columnId="net_edge"
                k="net_edge"
                label="Net edge"
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={toggleSort}
              />
              <ThStatic columnId="signal" label="Signal" className="px-3 py-2" />
              <Th
                columnId="final_size_pct"
                k="final_size_pct"
                label="Pos %"
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={toggleSort}
              />
              <ThStatic columnId="earnings" label="Earnings" className="px-3 py-2" />
              <Th
                columnId="expiry"
                k="expiry"
                label="Expiry"
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={toggleSort}
              />
              <ThStatic columnId="actions" label="Actions" className="px-3 py-2 text-right" />
            </tr>
          </thead>
          <tbody>
            {sorted.map((row, i) => (
              <Row
                key={row.ticker + i}
                row={row}
                index={i}
                isLoading={isLoading}
                onSelect={() => onSelectTicker(row.ticker)}
                onEarningsPlay={() => onOpenEarningsPlay(row.ticker)}
                onRetry={() => onRetryTicker(row.ticker)}
              />
            ))}
          </tbody>
        </table>
      </div>}
    </div>
  )
}

function MobileMetric({
  label,
  value,
  tone = 'text-gray-200',
}: {
  label: string
  value: ReactNode
  tone?: string
}) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-gray-500">{label}</div>
      <div className={`mt-1 font-mono text-sm ${tone}`}>{value}</div>
    </div>
  )
}

function MobileRowCard({
  row,
  index,
  isLoading,
  onSelect,
  onEarningsPlay,
  onRetry,
}: {
  row: VolSignal
  index: number
  isLoading: boolean
  onSelect: () => void
  onEarningsPlay: () => void
  onRetry: () => void
}) {
  const signal = row.signal ?? 'NO_DATA'
  return (
    <article
      className={`animate-row-in bg-white/[0.015] p-4 ${rowBorder(signal)}`}
      style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-mono text-lg font-semibold text-white">{row.ticker}</div>
          <div className="mt-1 font-mono text-sm text-gray-300">
            {isLoading
              ? '更新中…'
              : (row.price ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </div>
        </div>
        <MetricBadge
          signal={signal}
          earningsFlag={row.earnings_flag}
          ivSource={row.iv_source === 'yfinance' ? 'yfinance' : undefined}
        />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <MobileMetric
          label="净边际"
          value={fmt(row.net_edge)}
          tone={
            row.net_edge == null ? 'text-gray-200' : row.net_edge >= 5
              ? 'text-sell'
              : row.net_edge <= -5
                ? 'text-buy'
                : 'text-gray-200'
          }
        />
        <MobileMetric label="ATM IV" value={fmt(row.atm_iv)} />
        <MobileMetric label="IVR / IVP" value={`${fmt(row.ivr)} / ${fmt(row.ivp)}`} />
        <MobileMetric
          label="动量 / IV$"
          value={
            <span>
              {row.momentum_score?.toFixed(1) ?? '—'} · {ivGradeBadge(row.iv_grade, row.atm_iv)}
            </span>
          }
        />
      </div>

      {missingData(row) && <p className="mt-2 text-xs text-amber-300">{missingData(row)}</p>}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {row.earnings_flag && (
          <button
            type="button"
            onClick={onEarningsPlay}
            className="rounded border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 font-mono text-[11px] text-amber-200"
          >
            财报机会
          </button>
        )}
        {signal === 'NO_DATA' && (
          <button
            type="button"
            onClick={() => void onRetry()}
            className="rounded border border-sky-400/30 px-3 py-1.5 font-mono text-[11px] text-sky-300"
          >
            重新获取
          </button>
        )}
        <button
          type="button"
          onClick={onSelect}
          className="rounded border border-white/[0.1] px-3 py-1.5 font-mono text-[11px] text-gray-200"
        >
          查看详情
        </button>
      </div>
    </article>
  )
}

function Th({
  columnId,
  k,
  label,
  sortKey,
  sortDir,
  onSort,
  extraIcon,
  className,
}: {
  columnId: ColumnTooltipId
  k: SortKey
  label: string
  sortKey: SortKey
  sortDir: 'asc' | 'desc'
  onSort: (k: SortKey) => void
  extraIcon?: ReactNode
  className?: string
}) {
  const active = sortKey === k
  return (
    <th
      className={`cursor-pointer select-none px-3 py-2 hover:text-gray-300 ${className ?? ''}`}
      onClick={() => onSort(k)}
    >
      <ColumnTooltipTrigger columnId={columnId} variant="header">
        <span className="inline-flex items-center gap-1">
          {label}
          {extraIcon}
          {active &&
            (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
        </span>
      </ColumnTooltipTrigger>
    </th>
  )
}

function ThStatic({
  columnId,
  label,
  className,
}: {
  columnId: ColumnTooltipId
  label: string
  className: string
}) {
  return (
    <th className={className}>
      <ColumnTooltipTrigger columnId={columnId} variant="header">
        {label}
      </ColumnTooltipTrigger>
    </th>
  )
}

function TdTip({
  columnId,
  className,
  children,
}: {
  columnId: ColumnTooltipId
  className?: string
  children: ReactNode
}) {
  return (
    <td className={className}>
      <ColumnTooltipTrigger columnId={columnId} variant="cell">
        {children}
      </ColumnTooltipTrigger>
    </td>
  )
}

function rowBorder(sig: string) {
  if (sig === 'SELL_VOL') return 'border-l-[3px] border-l-sell'
  if (sig === 'BUY_VOL') return 'border-l-[3px] border-l-buy'
  return 'border-l-[3px] border-l-gray-600'
}

function NetEdgeBar({ v }: { v: number }) {
  const cap = 15
  const pct = Math.min(100, (Math.abs(v) / cap) * 100)
  const color = v >= 5 ? 'bg-sell' : v <= -5 ? 'bg-buy' : 'bg-gray-500'
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 font-mono text-xs text-gray-200">{v.toFixed(1)}%</span>
      <div className="h-2 flex-1 overflow-hidden rounded bg-white/[0.06]">
        <div
          className={`h-full ${color} transition-all`}
          style={{ width: `${pct}%`, marginLeft: v < 0 ? `${100 - pct}%` : 0 }}
        />
      </div>
    </div>
  )
}

function Row({
  row,
  index,
  isLoading,
  onSelect,
  onEarningsPlay,
  onRetry,
}: {
  row: VolSignal
  index: number
  isLoading: boolean
  onSelect: () => void
  onEarningsPlay: () => void
  onRetry: () => void
}) {
  const signal = row.signal ?? 'NO_DATA'
  return (
    <tr
      className={`animate-row-in cursor-pointer border-b border-white/[0.04] bg-white/[0.02] hover:bg-white/[0.05] ${rowBorder(
        signal,
      )}`}
      style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
      onClick={onSelect}
    >
      <TdTip columnId="ticker" className="px-3 py-2 font-mono text-sm font-semibold text-white">
        {row.ticker}
      </TdTip>
      <TdTip columnId="price" className="px-3 py-2 font-mono text-xs text-gray-300">
        {isLoading ? (
          <span className="inline-block h-4 w-16 animate-pulse rounded bg-white/10" />
        ) : (
          (row.price ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })
        )}
      </TdTip>
      <TdTip columnId="atm_iv" className="px-3 py-2 font-mono text-xs">
        <span className="inline-flex items-center gap-1.5">
          {fmt(row.atm_iv)}
          <span
            title={
              row.iv_timestamp
                ? `IV snapshot: ${new Date(row.iv_timestamp).toLocaleString()}`
                : 'IV snapshot timestamp unavailable'
            }
          >
            <Clock3 className="h-3 w-3 text-gray-500" />
          </span>
        </span>
      </TdTip>
      <TdTip columnId="ivr" className={`px-3 py-2 font-mono text-xs ${ivpClass(row.ivr)}`}>
        {fmt(row.ivr)}
      </TdTip>
      <TdTip columnId="ivp" className={`px-3 py-2 font-mono text-xs ${ivpClass(row.ivp)}`}>
        {fmt(row.ivp)}
      </TdTip>
      <TdTip
        columnId="momentum_score"
        className={`px-3 py-2 font-mono text-xs ${momClass(row.momentum_score)}`}
      >
        {row.momentum_score?.toFixed(1) ?? '—'}
      </TdTip>
      <TdTip columnId="iv_grade" className="px-3 py-2">
        {ivGradeBadge(row.iv_grade, row.atm_iv)}
      </TdTip>
      <TdTip columnId="garch_rv" className="px-3 py-2 font-mono text-xs">
        {fmt(row.garch_rv)}
      </TdTip>
      <TdTip columnId="spread_iv_rv" className="px-3 py-2 font-mono text-xs">
        {fmt(row.spread_iv_rv)}
      </TdTip>
      <TdTip columnId="net_edge" className="px-3 py-2">
        {row.net_edge != null && Number.isFinite(row.net_edge) ? (
          <NetEdgeBar v={row.net_edge} />
        ) : (
          <span className="text-xs text-gray-500">—</span>
        )}
      </TdTip>
      <TdTip columnId="signal" className="px-3 py-2">
        <MetricBadge
          signal={signal}
          earningsFlag={row.earnings_flag}
          ivSource={row.iv_source === 'yfinance' ? 'yfinance' : undefined}
        />
        {missingData(row) && <div className="mt-1 text-[10px] text-amber-300">{missingData(row)}</div>}
      </TdTip>
      <TdTip columnId="final_size_pct" className="px-3 py-2 font-mono text-xs">
        {fmt(row.final_size_pct)}
      </TdTip>
      <TdTip columnId="earnings" className="px-3 py-2">
        {row.earnings_flag ? earningsPill(row.days_to_earnings) : <span className="text-gray-600">—</span>}
      </TdTip>
      <TdTip columnId="expiry" className="px-3 py-2 font-mono text-[11px] text-gray-400">
        {row.expiry || '—'}
      </TdTip>
      <TdTip columnId="actions" className="px-3 py-2 text-right">
        <div className="flex items-center justify-end gap-1.5">
          {row.earnings_flag && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onEarningsPlay()
              }}
              className="rounded border border-amber-400/40 bg-amber-400/10 px-2 py-1 font-mono text-[10px] uppercase text-amber-200 hover:bg-amber-400/20"
            >
              ERN PLAY
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onSelect()
            }}
            className="rounded border border-white/[0.08] px-2 py-1 font-mono text-[10px] uppercase text-gray-300 hover:border-accent/40 hover:text-accent"
          >
            Detail
          </button>
          {signal === 'NO_DATA' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                void onRetry()
              }}
              className="rounded border border-white/[0.08] px-2 py-1 font-mono text-[10px] uppercase text-gray-300 hover:border-sky-400/40 hover:text-sky-300"
            >
              ↻ Retry
            </button>
          )}
        </div>
      </TdTip>
    </tr>
  )
}

function fmt(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return '—'
  return `${n.toFixed(1)}%`
}

function ivpClass(v?: number | null) {
  if (v == null || Number.isNaN(v)) return 'text-gray-500'
  if (v > 80) return 'text-sell'
  if (v < 20) return 'text-buy'
  return 'text-gray-300'
}

function momClass(v?: number | null) {
  if (v == null || Number.isNaN(v)) return 'text-gray-500'
  if (v > 65) return 'text-buy'
  if (v < 35) return 'text-sell'
  return 'text-gray-300'
}

function ivGradeBadge(grade?: string, atmIv?: number | null) {
  if (atmIv == null || atmIv <= 0) {
    return (
      <span className="inline-flex rounded border border-gray-500/40 px-2 py-0.5 font-mono text-[10px] text-gray-300">
        ?
      </span>
    )
  }
  const g = (grade || 'N/A').trim().charAt(0).toUpperCase()
  let cls = 'border-gray-500/40 text-gray-300'
  if (g === 'A') cls = 'border-buy/40 text-buy'
  else if (g === 'B') cls = 'border-yellow-400/40 text-yellow-300'
  else if (g === 'C') cls = 'border-orange-400/40 text-orange-300'
  else if (g === 'D') cls = 'border-sell/40 text-sell'
  return (
    <span className={`inline-flex rounded border px-2 py-0.5 font-mono text-[10px] ${cls}`}>
      {g || 'N/A'}
    </span>
  )
}
