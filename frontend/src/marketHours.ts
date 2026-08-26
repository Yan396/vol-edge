export const US_MARKET_TIME_ZONE = 'America/New_York'

const marketClockFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: US_MARKET_TIME_ZONE,
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function isUsMarketOpenAt(at: Date = new Date()): boolean {
  if (Number.isNaN(at.getTime())) return false

  const clock: Record<string, string> = {}
  for (const part of marketClockFormatter.formatToParts(at)) {
    clock[part.type] = part.value
  }

  if (!['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(clock.weekday)) return false

  const minutes = Number(clock.hour) * 60 + Number(clock.minute)
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60
}
