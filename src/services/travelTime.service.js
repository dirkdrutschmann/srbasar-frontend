export const TRAVEL_MODES = [
  { id: 'car', label: 'Auto', icon: ['fas', 'car'] },
  { id: 'bike', label: 'Fahrrad', icon: ['fas', 'bicycle'] },
  { id: 'transit', label: 'ÖPNV', icon: ['fas', 'train-subway'] }
]

export const DEFAULT_TRAVEL_MODE = 'car'
export const DEFAULT_MAX_TRAVEL_MINUTES = 45
export const TRAVEL_MIN_MINUTES = 5
export const TRAVEL_MAX_MINUTES = 120

const GEOCODE_CACHE_KEY = 'srbasar-geocode-cache-v1'
const TRAVEL_CACHE_KEY = 'srbasar-travel-cache-v1'
const GEOCODE_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days
const GEOCODE_MISS_TTL_MS = 15 * 60 * 1000 // 15 minutes
const TRAVEL_CAR_BIKE_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours
const TRAVEL_TRANSIT_TTL_MS = 2 * 60 * 60 * 1000 // 2 hours
const MAX_GEOCODE_CACHE_ENTRIES = 500
const MAX_TRAVEL_CACHE_ENTRIES = 1000
const OSRM_BATCH_SIZE = 40
const REQUEST_TIMEOUT_MS = 10000

const NOMINATIM_URL = import.meta.env?.VITE_NOMINATIM_API_URL || 'https://nominatim.openstreetmap.org/search'
const PHOTON_URL = import.meta.env?.VITE_PHOTON_API_URL || 'https://photon.komoot.io/api/'
const OSRM_CAR_URL = import.meta.env?.VITE_OSRM_CAR_URL || 'https://routing.openstreetmap.de/routed-car/table/v1/driving'
const OSRM_CAR_FALLBACK_URL = import.meta.env?.VITE_OSRM_FALLBACK_URL || 'https://router.project-osrm.org/table/v1/driving'
const OSRM_BIKE_URL = import.meta.env?.VITE_OSRM_BIKE_URL || 'https://routing.openstreetmap.de/routed-bike/table/v1/bike'
const TRANSITOUS_URL = import.meta.env?.VITE_TRANSITOUS_API_URL || 'https://api.transitous.org/api/v1/plan'
const VBB_TRANSPORT_URL = import.meta.env?.VITE_VBB_TRANSPORT_API_URL || 'https://v6.vbb.transport.rest'
const DB_TRANSPORT_URL = import.meta.env?.VITE_DB_TRANSPORT_API_URL || 'https://v6.db.transport.rest'

const memoryGeocodeCache = new Map()
const memoryTravelCache = new Map()
const pendingGeocodeRequests = new Map()
const providerNextAllowedAt = new Map()

function getDefaultStorage() {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function readPersistentCache(storage, storageKey) {
  if (!storage) return {}
  try {
    const raw = storage.getItem(storageKey)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writePersistentCache(storage, storageKey, entriesObject, maxEntries) {
  if (!storage) return
  try {
    const now = Date.now()
    const validEntries = Object.entries(entriesObject).filter(
      ([, entry]) => entry && typeof entry === 'object' && Number(entry.expiresAt) > now
    )
    validEntries.sort((first, second) => Number(second[1].updatedAt || 0) - Number(first[1].updatedAt || 0))
    const trimmed = Object.fromEntries(validEntries.slice(0, maxEntries))
    storage.setItem(storageKey, JSON.stringify(trimmed))
  } catch {
    // Ignore storage quota or private mode errors gracefully.
  }
}

export function normalizeAddressKey(address) {
  return String(address || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

export function isValidCoords(coords) {
  if (!coords || typeof coords !== 'object') return false
  const lat = Number(coords.latitude)
  const lon = Number(coords.longitude)
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180
}

export function haversineDistanceKm(origin, destination) {
  if (!isValidCoords(origin) || !isValidCoords(destination)) return null
  const toRad = (deg) => (deg * Math.PI) / 180
  const lat1 = toRad(Number(origin.latitude))
  const lat2 = toRad(Number(destination.latitude))
  const dLat = lat2 - lat1
  const dLon = toRad(Number(destination.longitude) - Number(origin.longitude))
  const sinLat = Math.sin(dLat / 2)
  const sinLon = Math.sin(dLon / 2)
  const a = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon
  const c = 2 * Math.atan2(Math.sqrt(Math.min(1, a)), Math.sqrt(Math.max(0, 1 - a)))
  return 6371 * c
}

export function estimateTravelMinutesFromDistance(distanceKm, mode = DEFAULT_TRAVEL_MODE) {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return null
  if (mode === 'bike') {
    const routeDistance = distanceKm * 1.25
    return Math.max(1, Math.round((routeDistance / 16) * 60))
  }
  if (mode === 'transit') {
    const routeDistance = distanceKm * 1.3
    const speedKmh = distanceKm < 5 ? 16 : 26
    return Math.max(3, Math.round((routeDistance / speedKmh) * 60 + 8))
  }
  // Car estimate with slight detour & urban traffic overhead
  const routeDistance = distanceKm * 1.25
  const speedKmh = distanceKm < 10 ? 32 : 55
  return Math.max(2, Math.round((routeDistance / speedKmh) * 60 + 3))
}

export function formatTravelDuration(minutes, { estimated = false } = {}) {
  if (!Number.isFinite(minutes) || minutes < 0) return 'Anfahrt unbekannt'
  const rounded = Math.max(1, Math.round(minutes))
  const prefix = estimated ? '~' : ''

  if (rounded < 60) {
    return `${prefix}${rounded} Min.`
  }

  const hours = Math.floor(rounded / 60)
  const remainingMinutes = rounded % 60
  if (remainingMinutes === 0) {
    return `${prefix}${hours} Std.`
  }
  return `${prefix}${hours} Std. ${remainingMinutes} Min.`
}

export function getTravelModeMeta(modeId) {
  return TRAVEL_MODES.find((mode) => mode.id === modeId) || TRAVEL_MODES[0]
}

export function getTransitTimeBucket(dateInput) {
  const date = dateInput ? new Date(dateInput) : new Date()
  if (Number.isNaN(date.getTime())) return 'wk-12'

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Berlin',
    weekday: 'short',
    hour: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const dayType = values.weekday === 'Sat' ? 'sa' : values.weekday === 'Sun' ? 'su' : 'wk'
  const hourBucket = Math.floor(Number(values.hour || 12) / 2) * 2
  return `${dayType}-${String(hourBucket).padStart(2, '0')}`
}

export function getTravelCacheKey(origin, destination, mode, timeBucket = 'any') {
  const oLat = Number(origin.latitude).toFixed(4)
  const oLon = Number(origin.longitude).toFixed(4)
  const dLat = Number(destination.latitude).toFixed(4)
  const dLon = Number(destination.longitude).toFixed(4)
  const bucket = mode === 'transit' ? timeBucket : 'any'
  return `${oLat},${oLon}|${dLat},${dLon}|${mode}|${bucket}`
}

export function getVenueCacheKey(game) {
  if (isValidCoords(game?.coordinates)) {
    return `coords:${Number(game.coordinates.latitude).toFixed(5)},${Number(game.coordinates.longitude).toFixed(5)}`
  }
  const addressQuery = buildVenueAddressQuery(game)
  return addressQuery ? `addr:${normalizeAddressKey(addressQuery)}` : null
}

export function buildVenueAddressQuery(game) {
  if (!game) return ''
  const parts = []
  if (game.address) parts.push(game.address)
  else {
    if (game.venue && game.venue !== 'Halle nicht angegeben' && game.venue !== 'Halle folgt') {
      parts.push(game.venue)
    }
    if (game.city && game.city !== 'Ort nicht angegeben') {
      parts.push(game.city)
    }
  }
  return parts.join(', ').trim()
}

async function waitForProviderSlot(providerName, minIntervalMs, signal) {
  if (minIntervalMs <= 0) return
  const now = Date.now()
  const nextAllowed = providerNextAllowedAt.get(providerName) || 0
  const delayMs = Math.max(0, nextAllowed - now)
  providerNextAllowedAt.set(providerName, Math.max(now, nextAllowed) + minIntervalMs)

  if (delayMs <= 0) return
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, delayMs)
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer)
        reject(createAbortError())
      }
      if (signal.aborted) {
        clearTimeout(timer)
        reject(createAbortError())
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })
}

function createAbortError() {
  const error = new Error('Anfrage abgebrochen')
  error.name = 'AbortError'
  return error
}

async function fetchJsonWithTimeout(url, { fetchImpl = globalThis.fetch, signal, headers = {}, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const controller = new AbortController()
  let timedOut = false
  const timeoutId = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const onParentAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId)
      throw createAbortError()
    }
    signal.addEventListener('abort', onParentAbort, { once: true })
  }

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...headers
      },
      signal: controller.signal
    })

    if (response.status === 429) {
      const rateLimitError = new Error('API-Rate-Limit erreicht')
      rateLimitError.code = 'RATE_LIMITED'
      rateLimitError.status = 429
      throw rateLimitError
    }

    if (!response.ok) {
      const httpError = new Error(`HTTP ${response.status}`)
      httpError.status = response.status
      throw httpError
    }

    return await response.json()
  } catch (error) {
    if (timedOut) {
      const timeoutError = new Error('Zeitüberschreitung bei der Routenabfrage')
      timeoutError.code = 'TIMEOUT'
      throw timeoutError
    }
    throw error
  } finally {
    clearTimeout(timeoutId)
    if (signal) signal.removeEventListener('abort', onParentAbort)
  }
}

function getCachedGeocode(key, storage) {
  const now = Date.now()
  const memEntry = memoryGeocodeCache.get(key)
  if (memEntry && memEntry.expiresAt > now) {
    return { hit: true, value: memEntry.value }
  }

  const persistent = readPersistentCache(storage, GEOCODE_CACHE_KEY)
  const stored = persistent[key]
  if (stored && Number(stored.expiresAt) > now) {
    memoryGeocodeCache.set(key, stored)
    return { hit: true, value: stored.value }
  }

  return { hit: false, value: null }
}

function setCachedGeocode(key, value, storage) {
  const now = Date.now()
  const ttl = value ? GEOCODE_TTL_MS : GEOCODE_MISS_TTL_MS
  const entry = { value, updatedAt: now, expiresAt: now + ttl }
  memoryGeocodeCache.set(key, entry)

  const persistent = readPersistentCache(storage, GEOCODE_CACHE_KEY)
  persistent[key] = entry
  writePersistentCache(storage, GEOCODE_CACHE_KEY, persistent, MAX_GEOCODE_CACHE_ENTRIES)
}

function getCachedTravel(key, storage) {
  const now = Date.now()
  const memEntry = memoryTravelCache.get(key)
  if (memEntry && memEntry.expiresAt > now) {
    return memEntry.value
  }

  const persistent = readPersistentCache(storage, TRAVEL_CACHE_KEY)
  const stored = persistent[key]
  if (stored && Number(stored.expiresAt) > now) {
    memoryTravelCache.set(key, stored)
    return stored.value
  }

  return null
}

function setCachedTravel(key, value, mode, storage) {
  if (!value || value.estimated) return
  const now = Date.now()
  const ttl = mode === 'transit' ? TRAVEL_TRANSIT_TTL_MS : TRAVEL_CAR_BIKE_TTL_MS
  const entry = { value, updatedAt: now, expiresAt: now + ttl }
  memoryTravelCache.set(key, entry)

  const persistent = readPersistentCache(storage, TRAVEL_CACHE_KEY)
  persistent[key] = entry
  writePersistentCache(storage, TRAVEL_CACHE_KEY, persistent, MAX_TRAVEL_CACHE_ENTRIES)
}

function formatNominatimDisplayName(item) {
  const addr = item?.address || {}
  const road = [addr.road || addr.pedestrian || addr.footway, addr.house_number].filter(Boolean).join(' ')
  const city = addr.city || addr.town || addr.village || addr.municipality || addr.suburb
  const postalCity = [addr.postcode, city].filter(Boolean).join(' ')
  const compact = [road, postalCity].filter(Boolean).join(', ')
  if (compact) return compact
  return String(item?.display_name || '').split(',').slice(0, 3).map((part) => part.trim()).filter(Boolean).join(', ')
}

function formatPhotonDisplayName(feature) {
  const props = feature?.properties || {}
  const street = [props.street || props.name, props.housenumber].filter(Boolean).join(' ')
  const postalCity = [props.postcode, props.city || props.town || props.village || props.county].filter(Boolean).join(' ')
  return [street, postalCity].filter(Boolean).join(', ') || props.name || 'Ausgewählter Ort'
}

export async function searchAddresses(query, {
  limit = 5,
  signal,
  fetchImpl = globalThis.fetch,
  minIntervalMs = 350
} = {}) {
  const trimmed = String(query || '').trim()
  if (trimmed.length < 2) return []

  // Primary: Nominatim (OpenStreetMap)
  try {
    await waitForProviderSlot('nominatim', minIntervalMs, signal)
    const params = new URLSearchParams({
      q: trimmed,
      format: 'jsonv2',
      addressdetails: '1',
      limit: String(limit),
      countrycodes: 'de',
      'accept-language': 'de'
    })
    const results = await fetchJsonWithTimeout(`${NOMINATIM_URL}?${params.toString()}`, {
      fetchImpl,
      signal
    })
    if (Array.isArray(results) && results.length) {
      return results
        .map((item) => {
          const latitude = Number(item.lat)
          const longitude = Number(item.lon)
          if (!isValidCoords({ latitude, longitude })) return null
          return {
            label: formatNominatimDisplayName(item) || trimmed,
            fullLabel: item.display_name || trimmed,
            latitude,
            longitude,
            provider: 'nominatim'
          }
        })
        .filter(Boolean)
    }
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    // Fall back to Photon on rate limit / network error
  }

  // Fallback: Photon (OpenStreetMap-based)
  try {
    const params = new URLSearchParams({
      q: trimmed,
      limit: String(limit),
      lang: 'de'
    })
    const payload = await fetchJsonWithTimeout(`${PHOTON_URL}?${params.toString()}`, {
      fetchImpl,
      signal
    })
    const features = Array.isArray(payload?.features) ? payload.features : []
    return features
      .map((feature) => {
        const coords = feature?.geometry?.coordinates
        if (!Array.isArray(coords) || coords.length < 2) return null
        const latitude = Number(coords[1])
        const longitude = Number(coords[0])
        if (!isValidCoords({ latitude, longitude })) return null
        return {
          label: formatPhotonDisplayName(feature),
          fullLabel: formatPhotonDisplayName(feature),
          latitude,
          longitude,
          provider: 'photon'
        }
      })
      .filter(Boolean)
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new Error('Adresssuche ist momentan nicht erreichbar. Bitte versuche es gleich erneut.')
  }
}

export async function geocodeAddress(address, {
  signal,
  fetchImpl = globalThis.fetch,
  storage = getDefaultStorage(),
  minIntervalMs = 1100
} = {}) {
  const key = normalizeAddressKey(address)
  if (!key) return null

  const cached = getCachedGeocode(key, storage)
  if (cached.hit) return cached.value

  if (pendingGeocodeRequests.has(key)) {
    return pendingGeocodeRequests.get(key)
  }

  const request = (async () => {
    try {
      const results = await searchAddresses(address, {
        limit: 1,
        signal,
        fetchImpl,
        minIntervalMs
      })
      const match = results[0] || null
      setCachedGeocode(key, match, storage)
      return match
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      return null
    } finally {
      pendingGeocodeRequests.delete(key)
    }
  })()

  pendingGeocodeRequests.set(key, request)
  return request
}

async function fetchOsrmTableBatch(origin, destinations, mode, {
  signal,
  fetchImpl = globalThis.fetch,
  minIntervalMs = 1100
} = {}) {
  const coords = [origin, ...destinations]
    .map((point) => `${Number(point.longitude).toFixed(6)},${Number(point.latitude).toFixed(6)}`)
    .join(';')
  const destinationIndices = destinations.map((_, index) => index + 1).join(';')
  const query = `sources=0&destinations=${destinationIndices}&annotations=duration,distance`

  const endpoints = mode === 'bike'
    ? [OSRM_BIKE_URL]
    : [OSRM_CAR_URL, OSRM_CAR_FALLBACK_URL]

  let lastError = null
  for (const endpoint of endpoints) {
    try {
      const throttleKey = endpoint.includes('routing.openstreetmap.de') ? 'osrm:fossgis' : `osrm:${mode}`
      await waitForProviderSlot(throttleKey, minIntervalMs, signal)
      const payload = await fetchJsonWithTimeout(`${endpoint}/${coords}?${query}`, {
        fetchImpl,
        signal
      })
      if (payload?.code === 'Ok' && Array.isArray(payload.durations?.[0])) {
        const durations = payload.durations[0]
        const distances = Array.isArray(payload.distances?.[0]) ? payload.distances[0] : []
        return destinations.map((_, index) => {
          const seconds = Number(durations[index])
          const meters = Number(distances[index])
          if (!Number.isFinite(seconds) || seconds < 0) return null
          return {
            durationMinutes: Math.max(1, Math.round(seconds / 60)),
            distanceKm: Number.isFinite(meters) ? Number((meters / 1000).toFixed(1)) : null,
            estimated: false,
            provider: 'osrm'
          }
        })
      }
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      lastError = error
    }
  }

  throw lastError || new Error('OSRM Routing nicht verfügbar')
}

async function fetchTransitousRoute(origin, destination, arrivalIso, {
  signal,
  fetchImpl = globalThis.fetch,
  minIntervalMs = 350
} = {}) {
  await waitForProviderSlot('transitous', minIntervalMs, signal)
  const params = new URLSearchParams({
    fromPlace: `${Number(origin.latitude).toFixed(6)},${Number(origin.longitude).toFixed(6)}`,
    toPlace: `${Number(destination.latitude).toFixed(6)},${Number(destination.longitude).toFixed(6)}`,
    arriveBy: 'true'
  })
  if (arrivalIso) params.set('time', arrivalIso)

  const payload = await fetchJsonWithTimeout(`${TRANSITOUS_URL}?${params.toString()}`, {
    fetchImpl,
    signal
  })

  const candidates = [
    ...(Array.isArray(payload?.itineraries) ? payload.itineraries : []),
    ...(Array.isArray(payload?.direct) ? payload.direct : [])
  ]

  let bestDurationSec = null
  let bestTransfers = null

  for (const candidate of candidates) {
    const duration = Number(candidate?.duration)
    if (!Number.isFinite(duration) || duration <= 0) continue
    if (bestDurationSec === null || duration < bestDurationSec) {
      bestDurationSec = duration
      bestTransfers = Number.isInteger(candidate?.transfers) ? candidate.transfers : null
    }
  }

  if (bestDurationSec === null) return null

  return {
    durationMinutes: Math.max(1, Math.round(bestDurationSec / 60)),
    transfers: bestTransfers,
    estimated: false,
    provider: 'transitous'
  }
}

async function fetchTransportRestRoute(baseUrl, providerKey, origin, destination, arrivalIso, {
  signal,
  fetchImpl = globalThis.fetch,
  minIntervalMs = 450
} = {}) {
  await waitForProviderSlot(providerKey, minIntervalMs, signal)
  const journeyParams = new URLSearchParams({
    'from.latitude': String(origin.latitude),
    'from.longitude': String(origin.longitude),
    'from.address': origin.label || 'Start',
    'to.latitude': String(destination.latitude),
    'to.longitude': String(destination.longitude),
    'to.address': 'Halle',
    results: '3'
  })
  if (arrivalIso) journeyParams.set('arrival', arrivalIso)

  const payload = await fetchJsonWithTimeout(`${baseUrl}/journeys?${journeyParams.toString()}`, {
    fetchImpl,
    signal
  })

  const journeys = Array.isArray(payload?.journeys) ? payload.journeys : []
  let bestDurationMs = null

  for (const journey of journeys) {
    const legs = Array.isArray(journey?.legs) ? journey.legs : []
    if (!legs.length) continue
    const start = Date.parse(legs[0].plannedDeparture || legs[0].departure || '')
    const end = Date.parse(legs[legs.length - 1].plannedArrival || legs[legs.length - 1].arrival || '')
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
    const durationMs = end - start
    if (bestDurationMs === null || durationMs < bestDurationMs) {
      bestDurationMs = durationMs
    }
  }

  if (bestDurationMs === null) return null

  return {
    durationMinutes: Math.max(1, Math.round(bestDurationMs / 60000)),
    estimated: false,
    provider: providerKey
  }
}

export async function calculateTravelTimesForGames({
  origin,
  games = [],
  mode = DEFAULT_TRAVEL_MODE,
  maxMinutes = DEFAULT_MAX_TRAVEL_MINUTES,
  signal,
  onProgress,
  fetchImpl = globalThis.fetch,
  storage = getDefaultStorage(),
  minIntervalMs = 1100,
  transitIntervalMs = 350
} = {}) {
  const resultsByGameId = new Map()
  if (!isValidCoords(origin) || !games.length) {
    return { results: resultsByGameId, rateLimited: false, unresolvedCount: 0, estimatedCount: 0 }
  }

  let rateLimited = false
  let unresolvedCount = 0
  let estimatedCount = 0

  // Step 1: Group games by unique venue (and time bucket for public transit)
  const routeGroups = new Map()

  for (const game of games) {
    const venueKey = getVenueCacheKey(game)
    if (!venueKey) {
      unresolvedCount += 1
      resultsByGameId.set(game.id, { status: 'missing_address', durationMinutes: null })
      continue
    }

    const timeBucket = mode === 'transit' ? getTransitTimeBucket(game.date) : 'any'
    const groupKey = `${venueKey}|${timeBucket}`
    if (!routeGroups.has(groupKey)) {
      routeGroups.set(groupKey, {
        groupKey,
        venueKey,
        timeBucket,
        sampleGame: game,
        coordinates: isValidCoords(game.coordinates) ? game.coordinates : null,
        addressQuery: buildVenueAddressQuery(game),
        gameIds: []
      })
    }
    routeGroups.get(groupKey).gameIds.push(game.id)
  }

  const groups = [...routeGroups.values()]
  const totalGroups = groups.length
  let completedGroups = 0
  const emitProgress = () => {
    if (typeof onProgress === 'function') {
      onProgress({ completed: completedGroups, total: totalGroups, results: new Map(resultsByGameId) })
    }
  }

  // Step 2: Geocode any venue lacking coordinates (deduplicated & cached)
  const geocodedVenues = new Map()
  for (const group of groups) {
    if (signal?.aborted) throw createAbortError()
    if (group.coordinates) continue

    if (geocodedVenues.has(group.venueKey)) {
      group.coordinates = geocodedVenues.get(group.venueKey)
      continue
    }

    if (group.addressQuery) {
      const resolved = await geocodeAddress(group.addressQuery, {
        signal,
        fetchImpl,
        storage,
        minIntervalMs
      })
      group.coordinates = resolved ? { latitude: resolved.latitude, longitude: resolved.longitude } : null
      geocodedVenues.set(group.venueKey, group.coordinates)
    }
  }

  // Step 3: Check travel time cache first
  const uncachedGroups = []
  for (const group of groups) {
    if (!isValidCoords(group.coordinates)) {
      unresolvedCount += group.gameIds.length
      for (const gameId of group.gameIds) {
        resultsByGameId.set(gameId, { status: 'missing_address', durationMinutes: null })
      }
      completedGroups += 1
      continue
    }

    const cacheKey = getTravelCacheKey(origin, group.coordinates, mode, group.timeBucket)
    group.cacheKey = cacheKey
    const cached = getCachedTravel(cacheKey, storage)
    if (cached) {
      for (const gameId of group.gameIds) {
        resultsByGameId.set(gameId, { status: 'ready', mode, ...cached })
      }
      completedGroups += 1
    } else {
      uncachedGroups.push(group)
    }
  }

  emitProgress()

  // Step 4: Route uncached groups
  if (mode === 'car' || mode === 'bike') {
    for (let index = 0; index < uncachedGroups.length; index += OSRM_BATCH_SIZE) {
      if (signal?.aborted) throw createAbortError()
      const batch = uncachedGroups.slice(index, index + OSRM_BATCH_SIZE)

      try {
        const batchResults = await fetchOsrmTableBatch(
          origin,
          batch.map((group) => group.coordinates),
          mode,
          { signal, fetchImpl, minIntervalMs }
        )

        batch.forEach((group, batchIndex) => {
          const route = batchResults[batchIndex]
          if (route && Number.isFinite(route.durationMinutes)) {
            setCachedTravel(group.cacheKey, route, mode, storage)
            for (const gameId of group.gameIds) {
              resultsByGameId.set(gameId, { status: 'ready', mode, ...route })
            }
          } else {
            const distKm = haversineDistanceKm(origin, group.coordinates)
            const fallbackMinutes = estimateTravelMinutesFromDistance(distKm, mode)
            estimatedCount += group.gameIds.length
            for (const gameId of group.gameIds) {
              resultsByGameId.set(gameId, {
                status: 'ready',
                mode,
                durationMinutes: fallbackMinutes,
                distanceKm: distKm !== null ? Number(distKm.toFixed(1)) : null,
                estimated: true,
                provider: 'estimate'
              })
            }
          }
          completedGroups += 1
        })
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        if (error?.code === 'RATE_LIMITED' || error?.status === 429) {
          rateLimited = true
        }
        // Graceful fallback to Haversine speed estimate so filtering stays usable
        for (const group of batch) {
          const distKm = haversineDistanceKm(origin, group.coordinates)
          const fallbackMinutes = estimateTravelMinutesFromDistance(distKm, mode)
          estimatedCount += group.gameIds.length
          for (const gameId of group.gameIds) {
            resultsByGameId.set(gameId, {
              status: 'ready',
              mode,
              durationMinutes: fallbackMinutes,
              distanceKm: distKm !== null ? Number(distKm.toFixed(1)) : null,
              estimated: true,
              provider: 'estimate'
            })
          }
          completedGroups += 1
        }
      }
      emitProgress()
    }
  } else {
    // Public Transit routing (Transitous / MOTIS with VBB & DB transport.rest fallbacks)
    const maxPlausibleStraightKm = Math.max(50, Number(maxMinutes || DEFAULT_MAX_TRAVEL_MINUTES) * 1.8)
    let transitousUnavailable = false
    let vbbUnavailable = false
    let dbUnavailable = false

    for (const group of uncachedGroups) {
      if (signal?.aborted) throw createAbortError()

      const distKm = haversineDistanceKm(origin, group.coordinates)
      if (distKm !== null && distKm > maxPlausibleStraightKm) {
        const fallbackMinutes = estimateTravelMinutesFromDistance(distKm, 'transit')
        estimatedCount += group.gameIds.length
        for (const gameId of group.gameIds) {
          resultsByGameId.set(gameId, {
            status: 'ready',
            mode: 'transit',
            durationMinutes: fallbackMinutes,
            distanceKm: Number(distKm.toFixed(1)),
            estimated: true,
            provider: 'estimate'
          })
        }
        completedGroups += 1
        emitProgress()
        continue
      }

      const arrivalDate = group.sampleGame?.date ? new Date(group.sampleGame.date) : null
      const arrivalIso = arrivalDate && !Number.isNaN(arrivalDate.getTime())
        ? arrivalDate.toISOString()
        : undefined

      let route = null
      if (!transitousUnavailable) {
        try {
          route = await fetchTransitousRoute(origin, group.coordinates, arrivalIso, {
            signal,
            fetchImpl,
            minIntervalMs: transitIntervalMs
          })
        } catch (error) {
          if (error?.name === 'AbortError') throw error
          if (error?.code === 'RATE_LIMITED' || error?.status === 429) {
            rateLimited = true
            transitousUnavailable = true
          } else if (error?.status === 403) {
            transitousUnavailable = true
          }
        }
      }

      if (!route && !vbbUnavailable) {
        try {
          route = await fetchTransportRestRoute(VBB_TRANSPORT_URL, 'vbb-transport', origin, group.coordinates, arrivalIso, {
            signal,
            fetchImpl,
            minIntervalMs: transitIntervalMs
          })
        } catch (error) {
          if (error?.name === 'AbortError') throw error
          if (error?.code === 'RATE_LIMITED' || error?.status === 429) {
            rateLimited = true
            vbbUnavailable = true
          }
        }
      }

      if (!route && !dbUnavailable) {
        try {
          route = await fetchTransportRestRoute(DB_TRANSPORT_URL, 'db-transport', origin, group.coordinates, arrivalIso, {
            signal,
            fetchImpl,
            minIntervalMs: transitIntervalMs
          })
        } catch (error) {
          if (error?.name === 'AbortError') throw error
          if (error?.code === 'RATE_LIMITED' || error?.status === 429) {
            rateLimited = true
            dbUnavailable = true
          }
        }
      }

      if (route && Number.isFinite(route.durationMinutes)) {
        setCachedTravel(group.cacheKey, route, 'transit', storage)
        for (const gameId of group.gameIds) {
          resultsByGameId.set(gameId, { status: 'ready', mode: 'transit', ...route })
        }
      } else {
        const fallbackMinutes = estimateTravelMinutesFromDistance(distKm, 'transit')
        estimatedCount += group.gameIds.length
        for (const gameId of group.gameIds) {
          resultsByGameId.set(gameId, {
            status: 'ready',
            mode: 'transit',
            durationMinutes: fallbackMinutes,
            distanceKm: distKm !== null ? Number(distKm.toFixed(1)) : null,
            estimated: true,
            provider: 'estimate'
          })
        }
      }

      completedGroups += 1
      emitProgress()
    }
  }

  return {
    results: resultsByGameId,
    rateLimited,
    unresolvedCount,
    estimatedCount
  }
}

export function clearTravelCaches(storage = getDefaultStorage()) {
  memoryGeocodeCache.clear()
  memoryTravelCache.clear()
  if (!storage) return
  try {
    storage.removeItem(GEOCODE_CACHE_KEY)
    storage.removeItem(TRAVEL_CACHE_KEY)
  } catch {
    // Ignore storage access errors.
  }
}
