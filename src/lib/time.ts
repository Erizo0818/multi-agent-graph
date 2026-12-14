// Time parsing and formatting. Orca writes timestamps three ways:
//   "2026-12-13 20:44:14"       (UTC, no zone marker)
//   "2026-12-13T20:48:25.401Z"
//   "2026-12-13T20:43:39Z"
// `new Date("2026-12-13 20:44:14")` reads the first form as local time, so parse by hand.
import { TEXT, type Lang } from './i18n'

const PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/

/** Milliseconds since the epoch, or null when the value is empty or not a timestamp. */
export function parseTime(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const match = PATTERN.exec(value.trim())
  if (!match) return null
  const [, year, month, day, hour, minute, second, fraction, zone] = match
  const millis = fraction ? Math.round(Number(fraction) * 1000) : 0
  let time = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second ?? 0),
    millis
  )
  if (zone && zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1
    const digits = zone.slice(1).replace(':', '')
    const offsetMinutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4))
    time -= sign * offsetMinutes * 60_000
  }
  return time
}

/** Minutes east of UTC for the local zone at that moment (480 for UTC+8). */
export function localOffsetMinutes(ms: number): number {
  return -new Date(ms).getTimezoneOffset()
}

function shifted(ms: number, offsetMinutes: number | undefined): Date {
  return new Date(ms + (offsetMinutes ?? localOffsetMinutes(ms)) * 60_000)
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

/** "04:44:14" in the local zone, or in the zone `offsetMinutes` east of UTC. */
export function formatClock(ms: number, offsetMinutes?: number): string {
  const date = shifted(ms, offsetMinutes)
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
}

/** "12-14 04:43" for the Run menu. */
export function formatDayTime(ms: number, offsetMinutes?: number): string {
  const date = shifted(ms, offsetMinutes)
  return `${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
}

/** "38秒", "4分11秒", "1时02分"; in English "38s", "4m 11s", "1h 02m". */
export function formatDuration(ms: number, lang: Lang = 'zh'): string {
  const text = TEXT[lang]
  const total = Math.max(0, Math.round(ms / 1000))
  if (total < 60) return text.seconds(total)
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return text.minutes(minutes, pad(total % 60))
  return text.hours(Math.floor(minutes / 60), pad(minutes % 60))
}

export function toIso(ms: number): string {
  return new Date(ms).toISOString()
}
