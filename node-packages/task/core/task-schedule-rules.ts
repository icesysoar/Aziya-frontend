/**
 * schedule-rules.ts — DSH `schedule_*` 的 RRULE 子集：解析 / 校验 / 下触发。纯函数，零 I/O，可单测。
 * 判据照 DSH `schedule_create` 的 `rrule`：一条 DTSTART 行 + 一条 RRULE 行。DTSTART 末 Z=UTC，
 * 或带 IANA `TZID`；固定偏移 `UTC+5`⇒`Etc/GMT-5`（名号反向）。首次触发 = 锚点后首个**实际**匹配时刻
 * （严格未来）；缺失的本地时刻跳过、不耗 COUNT；重叠取更早。
 * 本件实现 DSH 常用集：MINUTE/HOUR、DAILY、WEEKLY、MONTHLY、YEARLY，INTERVAL、BYHOUR/BYMINUTE、
 * BYDAY/BYSETPOS、BYMONTHDAY、BYWEEKNO、COUNT(≤1000, 不与 UNTIL 共存)/UNTIL(UTC末 Z)。禁 SECONDLY。
 * 墙钟→UTC：`墙UTC − 偏移(猜)` 迭代收敛（零依赖；跨 DST 保墙上钟）。服务层（落盘/投递/1min guard）另立。
 */

export type Freq = 'MINUTE' | 'HOURLY' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'

export interface ParsedSchedule {
  tzId: string | null
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  anchorUtc: number
  freq: Freq
  interval: number
  byHour: number[] | null
  byMinute: number[] | null
  byDay: number[] | null
  bySetPos: number | null
  byMonthDay: number[] | null
  byWeekNo: number[] | null
  count: number | null
  until: number | null
}

export class ScheduleRuleError extends Error {
  // ⚠ 不用构造参数属性（`constructor(public code …)`）：Node strip-only 剥不掉，后端启动即抛
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
    this.name = 'ScheduleRuleError'
  }
}

const BYDAY_MAP: Record<string, number> = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }
const MINUTE = 60000
const HOUR = 3600000
const DAY = 86400000
const MAX_ITERS = 2000000

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** 时区在 t 的 UTC 偏移（分钟；东为正）。读墙上值当 UTC 反推；迭代收敛。 */
function zoneOffsetMinutes(t: number, tz: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  })
  const parts = dtf.formatToParts(new Date(t))
  const n = (type: string) => parseInt(parts.find(p => p.type === type)?.value ?? '0', 10)
  const utcClock = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'), n('second'))
  return Math.round((utcClock - t) / MINUTE)
}

/** 目标时区墙上时间 → UTC 毫秒。UTC 直用；其余 `墙UTC − 偏移(猜)` 迭代收敛（Etc/GMT-x 也吃）。 */
function wallToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): number {
  if (tz === 'UTC') return Date.UTC(y, mo - 1, d, h, mi, s)
  const wallClock = Date.UTC(y, mo - 1, d, h, mi, s)
  let guess = wallClock
  for (let i = 0; i < 3; i++) guess = wallClock - zoneOffsetMinutes(guess, tz) * MINUTE
  return guess
}

function utcToWallParts(ts: number, tz: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  })
  const p = dtf.formatToParts(new Date(ts))
  const g = (k: string) => parseInt(p.find(x => x.type === k)?.value ?? '0', 10)
  return { year: g('year'), month: g('month'), day: g('day'), hour: g('hour') % 24, minute: g('minute'), second: g('second') }
}

/** O(1) 推进墙上 (y,mo,d) 共 n 天（n≥0）。 */
function addDays(y: number, mo: number, d: number, n: number): { year: number; month: number; day: number } {
  const dt = new Date(Date.UTC(y, mo - 1, d, 0, 0, 0) + n * DAY)
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() }
}

/** 一天内按 time 规则出候选 UTC（升序）：有 BYHOUR 则每小时各一次，否则用锚点时分。 */
function timesForDay(y: number, mo: number, d: number, tz: string, spec: ParsedSchedule): number[] {
  if (spec.byHour && spec.byHour.length) {
    const ms = (spec.byMinute && spec.byMinute.length) ? spec.byMinute : [0]
    const out: number[] = []
    for (const hh of spec.byHour) {
      if (hh < 0 || hh > 23) continue
      for (const mm of ms) {
        if (mm < 0 || mm > 59) continue
        out.push(wallToUtc(y, mo, d, hh, mm, 0, tz))
      }
    }
    return out
  }
  return [wallToUtc(y, mo, d, spec.hour, spec.minute, 0, tz)]
}

function numSet(v?: string): number[] | null {
  if (v === undefined || v === '') return null
  const arr = v.split(',').map(x => Number(x.trim())).filter(n => Number.isFinite(n))
  return arr.length ? arr.sort((a, b) => a - b) : null
}

function parseOffset(offset: string): { tzId: string | null; minutes: number } {
  const m = offset.match(/^([+-])(\d{2})(?::?(\d{2}))?$/)
  if (!m) throw new ScheduleRuleError('TZ_INVALID', `偏移解析不出：${offset}`)
  const sign = m[1] === '+' ? 1 : -1
  const h = Number(m[2])
  const mn = m[3] ? Number(m[3]) : 0
  if (h > 24 || mn > 59) throw new ScheduleRuleError('TZ_INVALID', `偏移越界：${offset}`)
  if (mn !== 0) throw new ScheduleRuleError('TZ_INVALID', `不支持非整小时偏移（${offset}）；请指定 IANA 时区（如 Asia/Shanghai）。`)
  const minutes = sign * (h * 60 + mn)
  return { tzId: null, minutes }
}

function parseDtStart(line: string): { tzId: string | null; year: number; month: number; day: number; hour: number; minute: number; second: number; anchorUtc: number } {
  const m = line.match(/^DTSTART(;TZID=([^;:]+))?:\s*(\S+)/i)
  if (!m) throw new ScheduleRuleError('DTSTART_INVALID', `DTSTART 解析不出：${line}`)
  let tzId: string | null = null
  let minutes: number | null = null
  if (m[2]) tzId = m[2]
  const dtRaw = m[3]
  const dtM = dtRaw.match(/^(\d{4})[-]?(\d{2})[-]?(\d{2})[ T](\d{2})[:]?(\d{2})[:]?(\d{2})(Z|[+-]\d{2}[:]?\d{2})?$/i)
  if (!dtM) throw new ScheduleRuleError('DTSTART_INVALID', `DTSTART 时间格式非法：${dtRaw}（须 YYYYMMDDTHHMMSS[Z|±HH[MM]] 或 ISO 带分隔符）`)
  const year = Number(dtM[1])
  const month = Number(dtM[2])
  const day = Number(dtM[3])
  const hour = Number(dtM[4])
  const minute = dtM[5] ? Number(dtM[5]) : 0
  const second = dtM[6] ? Number(dtM[6]) : 0
  const suffix = dtM[7]
  if (suffix) {
    if (suffix === 'Z') tzId = 'UTC'
    else { const r = parseOffset(suffix); if (r.minutes !== null) minutes = r.minutes }
  }
  if (minutes !== null) {
    const totalH = -Math.round(minutes / 60)
    tzId = `Etc/GMT${totalH > 0 ? '+' : ''}${totalH}`
  }
  else if (!tzId) tzId = 'UTC'
  if (year < 100 || year > 9999) throw new ScheduleRuleError('DTSTART_INVALID', `DTSTART 年份须 100-9999：${year}`)
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) throw new ScheduleRuleError('DTSTART_INVALID', `DTSTART 日期非法/不存在：${dtRaw}`)
  if (hour > 23 || minute > 59 || second > 59) throw new ScheduleRuleError('DTSTART_INVALID', `DTSTART 时分秒越界：${dtRaw}`)
  const anchorUtc = wallToUtc(year, month, day, hour, minute, second, tzId)
  return { tzId, year, month, day, hour, minute, second, anchorUtc }
}

function parseRrule(line: string): Omit<ParsedSchedule, 'tzId'|'year'|'month'|'day'|'hour'|'minute'|'second'|'anchorUtc'> {
  const body = line.replace(/^RRULE[:=]/i, '').trim()
  if (!body) throw new ScheduleRuleError('RRULE_INVALID', 'RRULE 缺内容。')
  const fields: Record<string, string> = {}
  for (const p of body.split(';')) {
    const c = p.trim()
    if (!c) continue
    const i = c.search(/[:=]/)
    if (i < 0) throw new ScheduleRuleError('RRULE_INVALID', `无分隔键值对：${c}（应为 FREQ=DAILY 或 FREQ=DAILY 形）`)
    fields[c.slice(0, i).trim().toUpperCase()] = c.slice(i + 1).trim()
  }
  const RECOGNIZED = ['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYMINUTE', 'BYHOUR', 'BYDAY', 'BYMONTHDAY', 'BYSETPOS', 'BYSECOND', 'BYWEEKNO', 'BYYEARDAY', 'BYMONTH', 'WKST']
  for (const k of Object.keys(fields)) {
    if (!RECOGNIZED.includes(k)) {
      throw new ScheduleRuleError('RRULE_INVALID', `未知 RRULE 键：${k}（支持 FREQ/INTERVAL/COUNT/UNTIL/BYHOUR/BYMINUTE/BYDAY/BYMONTHDAY/BYSETPOS）`)
    }
  }
  const freqRaw = (fields.FREQ ?? '').trim().toUpperCase()
  let freq: Freq
  if (freqRaw === 'MINUTE' || freqRaw === 'MINUTELY') freq = 'MINUTE'
  else if (freqRaw === 'HOUR' || freqRaw === 'HOURLY') freq = 'HOURLY'
  else if (freqRaw === 'DAILY') freq = 'DAILY'
  else if (freqRaw === 'WEEKLY') freq = 'WEEKLY'
  else if (freqRaw === 'MONTHLY') freq = 'MONTHLY'
  else if (freqRaw === 'YEARLY') freq = 'YEARLY'
  else {
    throw new ScheduleRuleError('RRULE_INVALID', `FREQ 须 MINUTELY/HOURLY/DAILY/WEEKLY/MONTHLY/YEARLY：${fields.FREQ ?? ''}`)
  }
  if (fields.BYSECOND !== undefined) throw new ScheduleRuleError('RRULE_INVALID', '不支持 BYSECOND（禁 SECONDLY）。')
  if (fields.BYYEARDAY !== undefined || fields.BYMONTH !== undefined || fields.WKST !== undefined) {
    throw new ScheduleRuleError('RRULE_UNSUPPORTED', 'BYSETPOS 之外暂不实现：BYYEARLY/BYMONTH/WKST。')
  }
  if (fields.COUNT && fields.UNTIL) throw new ScheduleRuleError('RRULE_CONFLICT', 'COUNT 与 UNTIL 不能共存。')
  const interval = fields.INTERVAL ? Math.max(1, Math.floor(Number(fields.INTERVAL))) : 1
  let byHour: number[] | null = null
  let byMinute: number[] | null = null
  if (fields.BYHOUR) {
    byHour = numSet(fields.BYHOUR)
    if (freq === 'MINUTE' || freq === 'HOURLY') throw new ScheduleRuleError('RRULE_INVALID', 'MINUTE/HOUR 不接受 BYHOUR。')
    byHour!.forEach(h => { if (h < 0 || h > 23) throw new ScheduleRuleError('RRULE_INVALID', `BYHOUR 越界：${h}`) })
  }
  if (fields.BYMINUTE) {
    byMinute = numSet(fields.BYMINUTE)
    if (freq === 'MINUTE' || freq === 'HOURLY') throw new ScheduleRuleError('RRULE_INVALID', 'MINUTE/HOUR 不接受 BYMINUTE。')
    byMinute!.forEach(mn => { if (mn < 0 || mn > 59) throw new ScheduleRuleError('RRULE_INVALID', `BYMINUTE 越界：${mn}`) })
  }
  let byDay: number[] | null = null
  if (fields.BYDAY) {
    if (freq === 'MINUTE' || freq === 'HOURLY') throw new ScheduleRuleError('RRULE_INVALID', 'MINUTE/HOUR 不接受 BYDAY。')
    byDay = fields.BYDAY.split(',').map(x => {
      const t = x.trim().toUpperCase()
      if (!(t in BYDAY_MAP)) throw new ScheduleRuleError('RRULE_INVALID', `BYDAY 不认：${x}`)
      return BYDAY_MAP[t]
    }).sort()
    if (freq === 'WEEKLY' && fields.BYWEEKNO) throw new ScheduleRuleError('RRULE_INVALID', 'WEEKLY 的 BYDAY 与 BYWEEKNO 不可共存。')
  }
  let bySetPos: number | null = null
  if (fields.BYSETPOS) {
    bySetPos = Number(fields.BYSETPOS)
    if (!Number.isFinite(bySetPos) || bySetPos === 0) {
      throw new ScheduleRuleError('RRULE_INVALID', `BYSETPOS 须非零整数：${fields.BYSETPOS}`)
    }
    const byDayArr = byDay ?? []
    const byMonthDayArr = numSet(fields.BYMONTHDAY) ?? []
    if (byDayArr.length === 0 && byMonthDayArr.length === 0) {
      throw new ScheduleRuleError('RRULE_INVALID', 'BYSETPOS 须配另一 BY 件（如 BYDAY/BYMONTHDAY）。')
    }
    let maxCandidates: number
    if (freq === 'WEEKLY') maxCandidates = byDayArr.length
    else if (freq === 'MONTHLY') maxCandidates = byDayArr.length > 0 ? byDayArr.length * 5 : byMonthDayArr.length
    else if (freq === 'YEARLY') maxCandidates = byDayArr.length > 0 ? byDayArr.length * 53 : byMonthDayArr.length
    else {
      throw new ScheduleRuleError('RRULE_INVALID', `BYSETPOS 须配 WEEKLY/MONTHLY/YEARLY（${freq} 无周期分组）。`)
    }
    if (maxCandidates === 0) {
      throw new ScheduleRuleError('RRULE_INVALID', 'BYSETPOS 无可选的候选日。')
    }
    if (Math.abs(bySetPos) > Math.min(maxCandidates, 366)) {
      throw new ScheduleRuleError('RRULE_INVALID', `BYSETPOS ${bySetPos} 超出每周期候选数 ${maxCandidates}。`)
    }
  }
  const byMonthDay = (freq === 'MINUTE' || freq === 'HOURLY') ? null : numSet(fields.BYMONTHDAY)
  let byWeekNo: number[] | null = null
  if (freq === 'WEEKLY') {
    if (fields.BYWEEKNO) byWeekNo = numSet(fields.BYWEEKNO)
  } else if (fields.BYWEEKNO) {
    throw new ScheduleRuleError('RRULE_INVALID', 'BYWEEKNO 只许 WEEKLY。')
  }
  let count: number | null = null
  if (fields.COUNT) {
    count = Math.floor(Number(fields.COUNT))
    if (!Number.isFinite(count) || count < 1 || count > 1000) throw new ScheduleRuleError('RRULE_COUNT', `COUNT 须 1-1000：${fields.COUNT}`)
  }
  let until: number | null = null
  if (fields.UNTIL) {
    const u = fields.UNTIL.trim()
    if (!/[Zz]$/.test(u)) throw new ScheduleRuleError('RRULE_UNTIL', `UNTIL 须 UTC 末 Z：${u}`)
    const iso = u.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/i, '$1-$2-$3T$4:$5:$6Z')
    const ms = Date.parse(iso)
    if (Number.isNaN(ms)) throw new ScheduleRuleError('RRULE_UNTIL', `UNTIL 解析不出：${u}`)
    until = ms
  }
  return { freq, interval, byHour, byMinute, byDay, bySetPos, byMonthDay, byWeekNo, count, until }
}

function allDatesOfWeekdayInMonth(year: number, month: number, wd: number): number[] {
  const total = daysInMonth(year, month)
  const firstWd = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  let off = (wd - firstWd + 7) % 7
  const out: number[] = []
  for (let d = 1 + off; d <= total; d += 7) out.push(d)
  return out
}

/**
 * 从锚点起按 FREQ 推进候选，回 ≥ from 的首个实际发生；t < 锚点跳过（不计 COUNT）；
 * COUNT/UNTIL 用尽则 null。候选升序，首个 ≥ from 即返回。
 */
export function nextOccurrence(spec: ParsedSchedule, from: number): number | null {
  const tz = spec.tzId || 'UTC'
  const maxCount = spec.count ?? Number.MAX_SAFE_INTEGER
  let consumed = 0
  let exhausted = false
  // 返回命中 ts；未命中则 null。t < 锚点直接跳过（不计）。
  function consume(t: number): number | null {
    if (exhausted) return null
    if (t < spec.anchorUtc) return null
    consumed += 1
    if (consumed > maxCount) { exhausted = true; return null }
    if (spec.until !== null && t > spec.until) { exhausted = true; return null }
    if (t > from) return t
    return null
  }
  if (spec.freq === 'MINUTE' || spec.freq === 'HOURLY') {
    const step = spec.freq === 'MINUTE' ? spec.interval * MINUTE : spec.interval * HOUR
    const base = spec.anchorUtc
    for (let i = 0; i < MAX_ITERS; i++) {
      const r = consume(base + i * step)
      if (r !== null) return r
      if (exhausted) break
    }
    return null
  }
  if (spec.freq === 'DAILY') {
    for (let i = 0; i < MAX_ITERS; i++) {
      if (exhausted) break
      const d = addDays(spec.year, spec.month, spec.day, i * spec.interval)
      for (const t of timesForDay(d.year, d.month, d.day, tz, spec)) {
        const r = consume(t)
        if (r !== null) return r
      }
    }
    return null
  }
  if (spec.freq === 'WEEKLY') {
    const anchorTs = Date.UTC(spec.year, spec.month - 1, spec.day, 0, 0, 0)
    const weekStart = anchorTs - (anchorTs % DAY + DAY) % DAY
    const byDay = spec.byDay
    for (let wk = 0; wk < MAX_ITERS; wk++) {
      if (exhausted) break
      const weekBase = weekStart + wk * spec.interval * 7 * DAY
      let picked: number[]
      if (byDay) {
        const dates: number[] = []
        for (let o = 0; o < 7; o++) {
          const ts = weekBase + o * DAY
          if (byDay.includes(new Date(ts).getUTCDay())) dates.push(ts)
        }
        if (spec.bySetPos !== null) {
          const k = spec.bySetPos > 0 ? spec.bySetPos - 1 : dates.length + spec.bySetPos
          picked = k >= 0 && k < dates.length ? [dates[k]] : []
        } else picked = dates
      } else {
        const anchorWd = new Date(anchorTs).getUTCDay()
        picked = [weekBase + anchorWd * DAY]
      }
      for (const ts of picked) {
        const wp = utcToWallParts(ts, tz)
        for (const t of timesForDay(wp.year, wp.month, wp.day, tz, spec)) {
          const r = consume(t)
          if (r !== null) return r
        }
      }
    }
    return null
  }
  if (spec.freq === 'MONTHLY' || spec.freq === 'YEARLY') {
    for (let p = 0; p < MAX_ITERS; p++) {
      if (exhausted) break
      const y = spec.freq === 'MONTHLY' ? spec.year + Math.floor(p * spec.interval / 12) : spec.year + p * spec.interval
      const mo = spec.freq === 'MONTHLY' ? 1 + (p * spec.interval % 12) : spec.month
      const dims = daysInMonth(y, mo)
      let days: number[] = []
      if (spec.byMonthDay) days = spec.byMonthDay.filter(d => d >= 1 && d <= dims)
      else if (spec.byDay) {
        const all = [...new Set(spec.byDay.flatMap(wd => allDatesOfWeekdayInMonth(y, mo, wd)))].sort((a, b) => a - b)
        if (spec.bySetPos !== null) {
          const k = spec.bySetPos > 0 ? spec.bySetPos - 1 : all.length + spec.bySetPos
          days = k >= 0 && k < all.length ? [all[k]] : []
        } else days = all
      } else days = [Math.min(spec.day, dims)]
      for (const d of days) {
        for (const t of timesForDay(y, mo, d, tz, spec)) {
          const r = consume(t)
          if (r !== null) return r
        }
      }
    }
    return null
  }
  return null
}

export function parseScheduleSpec(rrule: string): ParsedSchedule {
  const s = String(rrule || '').trim().replace(/\r/g, '\n')
  const lines = s.match(/\n/g) ? s.split(/\n/) : [s]
  if (lines.length !== 2) throw new ScheduleRuleError('RRULE_FORMAT', '需恰好两行：DTSTART、RRULE。')
  const [dt, rruleLine] = lines
  const anchor = parseDtStart(dt)
  const rest = parseRrule(rruleLine)
  return { ...rest, tzId: anchor.tzId, year: anchor.year, month: anchor.month, day: anchor.day, hour: anchor.hour, minute: anchor.minute, second: anchor.second, anchorUtc: anchor.anchorUtc }
}

export function describeNext(spec: ParsedSchedule, from: number): string | null {
  const t = nextOccurrence(spec, from)
  if (t == null) return null
  const p = utcToWallParts(t, spec.tzId || 'UTC')
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`
}
