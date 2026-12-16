export const WEEKDAY_OPTIONS = [
  { value: 1, short: 'Mo', label: 'Montag' },
  { value: 2, short: 'Di', label: 'Dienstag' },
  { value: 3, short: 'Mi', label: 'Mittwoch' },
  { value: 4, short: 'Do', label: 'Donnerstag' },
  { value: 5, short: 'Fr', label: 'Freitag' },
  { value: 6, short: 'Sa', label: 'Samstag' },
  { value: 0, short: 'So', label: 'Sonntag' }
]

export const LEAGUE_TYPE_OPTIONS = ['Herren', 'Damen', 'Jugend', 'Sonstige']

const LICENSE_ORDER = ['LSE', 'LSE+', 'LSD', 'LSC', 'LSB', 'LSA']

const WEEKDAY_KEY_TO_INDEX = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
}

export function parseLicenseTokens(rawLicense) {
  if (!rawLicense || typeof rawLicense !== 'string') return []
  const trimmed = rawLicense.trim()
  if (!trimmed || trimmed.toLowerCase() === 'nicht angegeben') return []

  return [...new Set(
    trimmed
      .split(/[,|/;]+/)
      .map((token) => token.trim())
      .filter(Boolean)
  )]
}

export function sortLicenseOptions(licenses) {
  return [...new Set(licenses.filter(Boolean))].sort((first, second) => {
    const firstRank = LICENSE_ORDER.indexOf(first)
    const secondRank = LICENSE_ORDER.indexOf(second)
    if (firstRank !== -1 && secondRank !== -1) return firstRank - secondRank
    if (firstRank !== -1) return -1
    if (secondRank !== -1) return 1
    return first.localeCompare(second, 'de-DE', { numeric: true, sensitivity: 'base' })
  })
}

export function getAvailableLicenseOptions(rawLicenseValues = []) {
  const tokens = rawLicenseValues.flatMap((value) => parseLicenseTokens(value))
  return sortLicenseOptions(tokens)
}

export function detectLeagueType(leagueName) {
  const raw = String(leagueName || '').trim()
  if (!raw || raw.toLowerCase() === 'liga nicht angegeben') return 'Sonstige'

  const normalized = raw.toLowerCase()

  // Youth leagues (checked first so e.g. "Mädchen U14" or "Damen U18" classifies as Jugend)
  if (
    /\b[mw]?u\s?-?\d{1,2}\b/i.test(raw)
    || /\b(jbbl|nbbl|wnbl|jugend|junior|junioren|mädchen|maedchen|jungen|mini|nachwuchs)\b/i.test(normalized)
  ) {
    return 'Jugend'
  }

  // Women's leagues
  if (
    /\b(damen|frauen|dbbl)\b/i.test(normalized)
    || /\b\d*\.?\s*(rl|ol|ll|bl|kl)\s*d\b/i.test(raw)
    || normalized.includes('damen')
    || normalized.includes('frauen')
  ) {
    return 'Damen'
  }

  // Men's leagues
  if (
    /\b(herren|männer|maenner|bbl|proa|prob)\b/i.test(normalized)
    || /\b\d*\.?\s*(rl|ol|ll|bl|kl)\s*h\b/i.test(raw)
    || normalized.includes('herren')
    || normalized.includes('männer')
  ) {
    return 'Herren'
  }

  return 'Sonstige'
}

export function parseTimeToMinutes(value) {
  if (typeof value !== 'string') return null
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return null

  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null

  return hours * 60 + minutes
}

export function formatMinutesToTime(totalMinutes) {
  if (!Number.isInteger(totalMinutes) || totalMinutes < 0 || totalMinutes > 1439) return ''
  const hours = String(Math.floor(totalMinutes / 60)).padStart(2, '0')
  const minutes = String(totalMinutes % 60).padStart(2, '0')
  return `${hours}:${minutes}`
}

export function getBerlinDateKey(dateInput) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput)
  if (Number.isNaN(date.getTime())) return ''

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

export function getGameBerlinDateTimeParts(game) {
  const date = new Date(game?.date)
  if (Number.isNaN(date.getTime())) {
    return { dateKey: '', weekday: null, minutes: null, endMinutes: null }
  }

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Berlin',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const dateKey = `${values.year}-${values.month}-${values.day}`
  const weekday = WEEKDAY_KEY_TO_INDEX[values.weekday] ?? null

  const rawTime = String(game?.time || '').trim()
  const timeRangeMatch = rawTime.match(/^(\d{1,2})[:.](\d{2})\s*[–-]\s*(\d{1,2})[:.](\d{2})$/)
  const singleTimeMatch = rawTime.match(/^(\d{1,2})[:.](\d{2})$/)

  let minutes = Number(values.hour) * 60 + Number(values.minute)
  let endMinutes = null

  if (timeRangeMatch) {
    minutes = Number(timeRangeMatch[1]) * 60 + Number(timeRangeMatch[2])
    endMinutes = Number(timeRangeMatch[3]) * 60 + Number(timeRangeMatch[4])
  } else if (singleTimeMatch) {
    minutes = Number(singleTimeMatch[1]) * 60 + Number(singleTimeMatch[2])
  }

  if (endMinutes === null && Number.isFinite(Number(game?.endTimestamp))) {
    const endDate = new Date(Number(game.endTimestamp))
    if (!Number.isNaN(endDate.getTime()) && getBerlinDateKey(endDate) === dateKey) {
      const endParts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Europe/Berlin',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
      }).formatToParts(endDate)
      const endValues = Object.fromEntries(endParts.map((part) => [part.type, part.value]))
      endMinutes = Number(endValues.hour) * 60 + Number(endValues.minute)
    }
  }

  return { dateKey, weekday, minutes, endMinutes }
}

export function matchesLicenseFilter(game, selectedLicenses = []) {
  if (!Array.isArray(selectedLicenses) || !selectedLicenses.length) return true
  const gameTokens = parseLicenseTokens(game?.license)
  if (!gameTokens.length) return false
  return selectedLicenses.some((selected) => gameTokens.includes(selected))
}

export function matchesLeagueTypeFilter(game, selectedLeagueTypes = []) {
  if (!Array.isArray(selectedLeagueTypes) || !selectedLeagueTypes.length) return true
  const gameType = detectLeagueType(game?.league || game?.tournamentType)
  return selectedLeagueTypes.includes(gameType)
}

export function matchesLeagueFilter(game, selectedLeagues = []) {
  if (!Array.isArray(selectedLeagues) || !selectedLeagues.length) return true
  return selectedLeagues.includes(game?.league)
}

export function matchesTimeWindow(game, timeFrom = '', timeTo = '') {
  const fromMinutes = parseTimeToMinutes(timeFrom)
  const toMinutes = parseTimeToMinutes(timeTo)
  if (fromMinutes === null && toMinutes === null) return true

  const { minutes } = getGameBerlinDateTimeParts(game)
  if (minutes === null) return false

  if (fromMinutes !== null && toMinutes !== null) {
    if (fromMinutes <= toMinutes) {
      return minutes >= fromMinutes && minutes <= toMinutes
    }
    // Overnight window (e.g. 20:00 - 02:00)
    return minutes >= fromMinutes || minutes <= toMinutes
  }

  if (fromMinutes !== null) return minutes >= fromMinutes
  return minutes <= toMinutes
}

export function isGameExcludedBySlot(game, slot) {
  if (!slot || typeof slot !== 'object') return false
  const { dateKey, weekday, minutes, endMinutes } = getGameBerlinDateTimeParts(game)

  const scope = slot.scope || 'all'
  if (scope === 'weekday') {
    const slotWeekday = Number(slot.weekday)
    if (!Number.isInteger(slotWeekday) || weekday !== slotWeekday) return false
  } else if (scope === 'date') {
    if (!slot.date || dateKey !== slot.date) return false
  } else if (scope !== 'all') {
    return false
  }

  const fromMinutes = parseTimeToMinutes(slot.from)
  const toMinutes = parseTimeToMinutes(slot.to)

  if (fromMinutes === null && toMinutes === null) {
    // Full-day exclusion is valid for a specific weekday or specific date, not 'all'
    return scope === 'weekday' || scope === 'date'
  }

  if (minutes === null) return false

  const start = fromMinutes ?? 0
  const end = toMinutes ?? 1439

  if (start <= end) {
    if (endMinutes !== null && endMinutes > minutes) {
      return minutes <= end && endMinutes >= start
    }
    return minutes >= start && minutes <= end
  }

  // Overnight exclusion
  return minutes >= start || minutes <= end
}

export function matchesExcludedTimeSlots(game, excludedTimeSlots = []) {
  if (!Array.isArray(excludedTimeSlots) || !excludedTimeSlots.length) return true
  return !excludedTimeSlots.some((slot) => isGameExcludedBySlot(game, slot))
}

export function formatShortDate(dateValue) {
  const [year, month, day] = String(dateValue || '').split('-')
  if (!year || !month || !day) return String(dateValue || '')
  return `${day}.${month}.${year}`
}

export function formatTimeSlotLabel(slot) {
  if (!slot) return ''
  const scope = slot.scope || 'all'
  let scopePrefix = 'Täglich'

  if (scope === 'weekday') {
    const weekdayOption = WEEKDAY_OPTIONS.find((item) => item.value === Number(slot.weekday))
    scopePrefix = weekdayOption ? weekdayOption.short : 'Tag'
  } else if (scope === 'date') {
    scopePrefix = formatShortDate(slot.date)
  }

  const hasFrom = parseTimeToMinutes(slot.from) !== null
  const hasTo = parseTimeToMinutes(slot.to) !== null

  if (hasFrom && hasTo) return `${scopePrefix} ${slot.from}–${slot.to}`
  if (hasFrom) return `${scopePrefix} ab ${slot.from}`
  if (hasTo) return `${scopePrefix} bis ${slot.to}`
  return `${scopePrefix} ganztägig`
}

export function isValidTimeSlot(slot) {
  if (!slot || typeof slot !== 'object') return false
  const scope = slot.scope || 'all'
  const hasFrom = parseTimeToMinutes(slot.from) !== null
  const hasTo = parseTimeToMinutes(slot.to) !== null

  if (scope === 'all') return hasFrom || hasTo
  if (scope === 'weekday') {
    const day = Number(slot.weekday)
    return Number.isInteger(day) && day >= 0 && day <= 6
  }
  if (scope === 'date') {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(slot.date || ''))
  }
  return false
}

export function getDateRangeForDateFilter(filters, referenceDate = new Date()) {
  const dateFilter = filters?.date || 'Alle Termine'
  if (dateFilter === 'Alle Termine') return {}

  if (dateFilter === 'Bestimmtes Datum') {
    return filters.dateValue ? { date: filters.dateValue } : {}
  }

  if (dateFilter === 'Datumsbereich') {
    const result = {}
    if (filters.dateFrom) result.dateFrom = filters.dateFrom
    if (filters.dateTo) result.dateTo = filters.dateTo
    if (result.dateFrom && result.dateTo && result.dateFrom > result.dateTo) {
      return { dateFrom: result.dateTo, dateTo: result.dateFrom }
    }
    return result
  }

  const todayStart = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate())
  const addDays = (date, days) => {
    const copy = new Date(date)
    copy.setDate(copy.getDate() + days)
    return copy
  }

  if (dateFilter === 'Heute') {
    return { date: getBerlinDateKey(todayStart) }
  }

  if (dateFilter === 'Später') {
    return { dateFrom: getBerlinDateKey(addDays(todayStart, 14)) }
  }

  if (dateFilter === 'Nächste Woche') {
    return {
      dateFrom: getBerlinDateKey(addDays(todayStart, 7)),
      dateTo: getBerlinDateKey(addDays(todayStart, 13))
    }
  }

  if (dateFilter === 'Dieses Wochenende') {
    const dayOfWeek = todayStart.getDay()
    const weekendStart = dayOfWeek === 6
      ? addDays(todayStart, -1)
      : dayOfWeek === 0
        ? todayStart
        : addDays(todayStart, (5 - dayOfWeek + 7) % 7)

    return {
      dateFrom: getBerlinDateKey(weekendStart),
      dateTo: getBerlinDateKey(addDays(weekendStart, dayOfWeek === 0 ? 0 : 2))
    }
  }

  // Diese Woche
  return {
    dateFrom: getBerlinDateKey(todayStart),
    dateTo: getBerlinDateKey(addDays(todayStart, 6))
  }
}

export function matchesDateFilter(game, filters, referenceDate = new Date()) {
  const range = getDateRangeForDateFilter(filters, referenceDate)
  if (!range.date && !range.dateFrom && !range.dateTo) return true

  const { dateKey } = getGameBerlinDateTimeParts(game)
  if (!dateKey) return false

  if (range.date) return dateKey === range.date
  if (range.dateFrom && dateKey < range.dateFrom) return false
  if (range.dateTo && dateKey > range.dateTo) return false
  return true
}

export function matchesTravelTimeFilter(travelEntry, travelFilter, { includePending = true } = {}) {
  if (!travelFilter?.enabled || !travelFilter?.origin) return true
  const maxMinutes = Number(travelFilter.maxMinutes)
  if (!Number.isFinite(maxMinutes) || maxMinutes <= 0) return true

  if (!travelEntry || travelEntry.status === 'pending') {
    return includePending
  }

  if (!Number.isFinite(travelEntry.durationMinutes)) {
    return false
  }

  return travelEntry.durationMinutes <= maxMinutes
}

export function needsClientSideFiltering(filters, sortBy = 'date') {
  if (!filters) return false
  if (Array.isArray(filters.leagueTypes) && filters.leagueTypes.length > 0) return true
  if (Array.isArray(filters.licenses) && filters.licenses.length > 0) {
    // Only a single exact 'LSE' selection can safely rely on backend srLizenzen=LSE
    if (!(filters.licenses.length === 1 && filters.licenses[0] === 'LSE')) return true
  }
  if (Array.isArray(filters.leagues) && filters.leagues.some((league) => league.includes(','))) return true
  if (parseTimeToMinutes(filters.timeFrom) !== null || parseTimeToMinutes(filters.timeTo) !== null) return true
  if (Array.isArray(filters.excludedTimeSlots) && filters.excludedTimeSlots.length > 0) return true
  if (filters.travelFilter?.enabled && filters.travelFilter?.origin) return true
  if (sortBy === 'travelTime') return true
  return false
}
