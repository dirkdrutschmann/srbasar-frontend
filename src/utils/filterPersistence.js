import {
  LEAGUE_TYPE_OPTIONS,
  getBerlinDateKey,
  isValidTimeSlot,
  parseTimeToMinutes
} from './gameFilters.js'
import {
  DEFAULT_MAX_TRAVEL_MINUTES,
  DEFAULT_TRAVEL_MODE,
  TRAVEL_MAX_MINUTES,
  TRAVEL_MIN_MINUTES,
  TRAVEL_MODES,
  isValidCoords
} from '../services/travelTime.service.js'

export const FILTER_STORAGE_KEY = 'srbasar-filter-state-v1'

const VALID_SOURCES = new Set(['Alle Quellen', 'TeamSL', 'Ballers Club'])
const VALID_DATE_OPTIONS = new Set([
  'Alle Termine',
  'Heute',
  'Diese Woche',
  'Dieses Wochenende',
  'Nächste Woche',
  'Bestimmtes Datum',
  'Datumsbereich'
])
const VALID_TRAVEL_MODES = new Set(TRAVEL_MODES.map((mode) => mode.id))
const VALID_SORT_FIELDS = new Set(['date', 'distance', 'travelTime', 'league', 'venue', 'homeTeam', 'awayTeam', 'license'])
const VALID_LEAGUE_TYPES = new Set(LEAGUE_TYPE_OPTIONS)

export function createDefaultTravelFilter() {
  return {
    enabled: false,
    address: '',
    origin: null,
    mode: DEFAULT_TRAVEL_MODE,
    maxMinutes: DEFAULT_MAX_TRAVEL_MINUTES
  }
}

export function createDefaultFilterState() {
  return {
    source: 'Alle Quellen',
    date: 'Alle Termine',
    dateValue: '',
    dateFrom: '',
    dateTo: '',
    timeFrom: '',
    timeTo: '',
    excludedTimeSlots: [],
    leagueTypes: [],
    leagues: [],
    venue: [],
    licenses: [],
    nearbyOnly: false,
    atRiskOnly: false,
    travelFilter: createDefaultTravelFilter()
  }
}

function getDefaultStorage() {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function sanitizeStringArray(value, allowedSet = null) {
  if (!Array.isArray(value)) return []
  return [...new Set(
    value
      .filter((entry) => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter((entry) => entry && (!allowedSet || allowedSet.has(entry)))
  )]
}

function isValidIsoDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function sanitizeTimeValue(value) {
  return parseTimeToMinutes(value) !== null ? value.trim() : ''
}

function sanitizeOrigin(origin) {
  if (!isValidCoords(origin)) return null
  return {
    latitude: Number(origin.latitude),
    longitude: Number(origin.longitude),
    label: typeof origin.label === 'string' ? origin.label.trim() : ''
  }
}

function sanitizeExcludedTimeSlots(slots, todayKey) {
  if (!Array.isArray(slots)) return []

  const seen = new Set()
  const sanitized = []
  for (const rawSlot of slots) {
    if (!rawSlot || typeof rawSlot !== 'object') continue
    const scope = ['all', 'weekday', 'date'].includes(rawSlot.scope) ? rawSlot.scope : 'all'
    const weekday = scope === 'weekday' ? Number(rawSlot.weekday) : null
    const date = scope === 'date' && isValidIsoDate(rawSlot.date) ? rawSlot.date : ''
    const from = sanitizeTimeValue(rawSlot.from)
    const to = sanitizeTimeValue(rawSlot.to)

    // Drop past specific-date exclusions so stale dates don't accumulate
    if (scope === 'date' && todayKey && date && date < todayKey) continue

    const slot = {
      id: typeof rawSlot.id === 'string' && rawSlot.id.trim()
        ? rawSlot.id.trim()
        : `${scope}-${weekday ?? ''}-${date}-${from}-${to}`,
      scope,
      weekday,
      date,
      from,
      to
    }

    if (!isValidTimeSlot(slot)) continue

    const dedupeKey = `${slot.scope}|${slot.weekday ?? ''}|${slot.date}|${slot.from}|${slot.to}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    sanitized.push(slot)
  }

  return sanitized
}

export function sanitizePersistedState(raw, { today = getBerlinDateKey(new Date()) } = {}) {
  const defaults = createDefaultFilterState()
  if (!raw || typeof raw !== 'object') {
    return {
      search: '',
      filters: defaults,
      selectedRadiusKm: 25,
      sortBy: 'date',
      sortDirection: 'ASC'
    }
  }

  const rawFilters = raw.filters && typeof raw.filters === 'object' ? raw.filters : {}
  const filters = createDefaultFilterState()

  if (VALID_SOURCES.has(rawFilters.source)) filters.source = rawFilters.source
  if (VALID_DATE_OPTIONS.has(rawFilters.date)) filters.date = rawFilters.date

  if (filters.date === 'Bestimmtes Datum') {
    if (isValidIsoDate(rawFilters.dateValue) && (!today || rawFilters.dateValue >= today)) {
      filters.dateValue = rawFilters.dateValue
    } else {
      filters.date = defaults.date
      filters.dateValue = ''
    }
  } else if (filters.date === 'Datumsbereich') {
    const validFrom = isValidIsoDate(rawFilters.dateFrom) ? rawFilters.dateFrom : ''
    const validTo = isValidIsoDate(rawFilters.dateTo) ? rawFilters.dateTo : ''
    if (validTo && today && validTo < today) {
      filters.date = defaults.date
    } else if (validFrom || validTo) {
      filters.dateFrom = validFrom
      filters.dateTo = validTo
    } else {
      filters.date = defaults.date
    }
  }

  filters.timeFrom = sanitizeTimeValue(rawFilters.timeFrom)
  filters.timeTo = sanitizeTimeValue(rawFilters.timeTo)
  filters.excludedTimeSlots = sanitizeExcludedTimeSlots(rawFilters.excludedTimeSlots, today)
  filters.leagueTypes = sanitizeStringArray(rawFilters.leagueTypes, VALID_LEAGUE_TYPES)
  filters.leagues = sanitizeStringArray(rawFilters.leagues)
  filters.venue = sanitizeStringArray(rawFilters.venue)
  filters.licenses = sanitizeStringArray(rawFilters.licenses)
  filters.atRiskOnly = Boolean(rawFilters.atRiskOnly)
  // nearbyOnly depends on browser GPS location, so keep radius persisted but don't auto-enable without GPS
  filters.nearbyOnly = false

  const rawTravel = rawFilters.travelFilter && typeof rawFilters.travelFilter === 'object'
    ? rawFilters.travelFilter
    : {}
  const origin = sanitizeOrigin(rawTravel.origin)
  const mode = VALID_TRAVEL_MODES.has(rawTravel.mode) ? rawTravel.mode : DEFAULT_TRAVEL_MODE
  const parsedMaxMinutes = Number(rawTravel.maxMinutes)
  const maxMinutes = Number.isFinite(parsedMaxMinutes)
    ? Math.max(TRAVEL_MIN_MINUTES, Math.min(TRAVEL_MAX_MINUTES, Math.round(parsedMaxMinutes)))
    : DEFAULT_MAX_TRAVEL_MINUTES

  filters.travelFilter = {
    enabled: Boolean(rawTravel.enabled && origin),
    address: typeof rawTravel.address === 'string' ? rawTravel.address.trim() : (origin?.label || ''),
    origin,
    mode,
    maxMinutes
  }

  const parsedRadius = Number(raw.selectedRadiusKm)
  const selectedRadiusKm = Number.isFinite(parsedRadius)
    ? Math.max(1, Math.min(100, Math.round(parsedRadius)))
    : 25

  let sortBy = VALID_SORT_FIELDS.has(raw.sortBy) ? raw.sortBy : 'date'
  if (sortBy === 'distance') sortBy = 'date'
  if (sortBy === 'travelTime' && !filters.travelFilter.enabled) sortBy = 'date'

  const sortDirection = raw.sortDirection === 'DESC' ? 'DESC' : 'ASC'
  const search = typeof raw.search === 'string' ? raw.search : ''

  return {
    search,
    filters,
    selectedRadiusKm,
    sortBy,
    sortDirection
  }
}

export function loadPersistedFilterState({ storage = getDefaultStorage(), today } = {}) {
  if (!storage) return sanitizePersistedState(null, { today })
  try {
    const raw = storage.getItem(FILTER_STORAGE_KEY)
    if (!raw) return sanitizePersistedState(null, { today })
    return sanitizePersistedState(JSON.parse(raw), { today })
  } catch {
    return sanitizePersistedState(null, { today })
  }
}

export function savePersistedFilterState(state, { storage = getDefaultStorage() } = {}) {
  if (!storage || !state) return false
  try {
    const payload = {
      version: 1,
      search: typeof state.search === 'string' ? state.search : '',
      filters: state.filters,
      selectedRadiusKm: state.selectedRadiusKm,
      sortBy: state.sortBy,
      sortDirection: state.sortDirection
    }
    storage.setItem(FILTER_STORAGE_KEY, JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

export function clearPersistedFilterState({ storage = getDefaultStorage() } = {}) {
  if (!storage) return false
  try {
    storage.removeItem(FILTER_STORAGE_KEY)
    return true
  } catch {
    return false
  }
}
