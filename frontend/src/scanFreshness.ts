import { isUsMarketOpenAt, US_MARKET_TIME_ZONE } from './marketHours'

export const MAX_SCAN_AGE_MS = 30 * 60 * 1000

export function normalizeScanTimestamp(value: string | undefined): string {
  if (!value) return ''
  return /[T ]/.test(value) && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? `${value}Z` : value
}

const sessionDate = new Intl.DateTimeFormat('en-CA', { timeZone: US_MARKET_TIME_ZONE })
const sessionClock = new Intl.DateTimeFormat('en-GB', { timeZone: US_MARKET_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export function isSnapshotStale(scannedAt: string | null | undefined, now = Date.now()): boolean {
  const stamp = Date.parse(normalizeScanTimestamp(scannedAt || ''))
  if (!Number.isFinite(stamp) || stamp > now + 60000 || now - stamp > MAX_SCAN_AGE_MS) return true
  if (!isUsMarketOpenAt(new Date(now))) return false
  const scan = new Date(stamp)
  return sessionDate.format(scan) !== sessionDate.format(now) || sessionClock.format(scan) < '09:30'
}

export function formatScanTime(scannedAt: string | null): string {
  const value = normalizeScanTimestamp(scannedAt || '')
  if (!value || !Number.isFinite(Date.parse(value))) return '尚无成功扫描'
  return `${new Intl.DateTimeFormat('zh-CN', { timeZone: US_MARKET_TIME_ZONE, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value))} ET`
}
