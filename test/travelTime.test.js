import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateTravelTimesForGames,
  clearTravelCaches,
  formatTravelDuration,
  geocodeAddress,
  searchAddresses
} from '../src/services/travelTime.service.js'

function createMemoryStorage() {
  const store = new Map()
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  }
}

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload
  }
}

test('formats travel durations cleanly including estimated prefix', () => {
  assert.equal(formatTravelDuration(18), '18 Min.')
  assert.equal(formatTravelDuration(22, { estimated: true }), '~22 Min.')
  assert.equal(formatTravelDuration(60), '1 Std.')
  assert.equal(formatTravelDuration(75), '1 Std. 15 Min.')
  assert.equal(formatTravelDuration(null), 'Anfahrt unbekannt')
})

test('geocodes via Nominatim with Photon fallback and caches results across calls', async () => {
  const storage = createMemoryStorage()
  clearTravelCaches(storage)

  let callCount = 0
  const mockFetch = async (url) => {
    callCount += 1
    if (url.includes('nominatim')) {
      return jsonResponse({}, 429)
    }
    return jsonResponse({
      features: [
        {
          geometry: { coordinates: [13.4132, 52.5219] },
          properties: { name: 'Alexanderplatz', postcode: '10178', city: 'Berlin' }
        }
      ]
    })
  }

  const suggestions = await searchAddresses('Alexanderplatz Berlin', {
    fetchImpl: mockFetch,
    minIntervalMs: 0
  })
  assert.equal(suggestions.length, 1)
  assert.equal(suggestions[0].provider, 'photon')
  assert.equal(suggestions[0].latitude, 52.5219)

  callCount = 0
  const first = await geocodeAddress('Alexanderplatz 1, Berlin', {
    fetchImpl: mockFetch,
    storage,
    minIntervalMs: 0
  })
  assert.equal(first.latitude, 52.5219)
  assert.equal(callCount, 2) // Nominatim 429 -> Photon fallback

  const second = await geocodeAddress('  alexanderplatz 1,   berlin ', {
    fetchImpl: mockFetch,
    storage,
    minIntervalMs: 0
  })
  assert.equal(second.latitude, 52.5219)
  assert.equal(callCount, 2) // Served completely from cache
})

test('batches OSRM car/bike table requests, deduplicates venues and caches routes', async () => {
  const storage = createMemoryStorage()
  clearTravelCaches(storage)

  const origin = { latitude: 52.5219, longitude: 13.4132 }
  const games = [
    { id: 'g1', date: '2026-12-19T10:00:00Z', coordinates: { latitude: 52.541, longitude: 13.404 }, venue: 'Halle A' },
    { id: 'g2', date: '2026-12-19T12:00:00Z', coordinates: { latitude: 52.541, longitude: 13.404 }, venue: 'Halle A' },
    { id: 'g3', date: '2026-12-19T14:00:00Z', coordinates: { latitude: 52.49, longitude: 13.35 }, venue: 'Halle B' },
    { id: 'g4', date: '2026-12-19T16:00:00Z', coordinates: null, venue: 'Halle nicht angegeben', city: 'Ort nicht angegeben' }
  ]

  let osrmCalls = 0
  const mockFetch = async () => {
    osrmCalls += 1
    return jsonResponse({
      code: 'Ok',
      durations: [[900, 1500]],
      distances: [[4200, 8100]]
    })
  }

  const firstRun = await calculateTravelTimesForGames({
    origin,
    games,
    mode: 'bike',
    maxMinutes: 30,
    fetchImpl: mockFetch,
    storage,
    minIntervalMs: 0
  })

  assert.equal(osrmCalls, 1) // 2 unique venues batched in 1 single table request
  assert.equal(firstRun.unresolvedCount, 1)
  assert.equal(firstRun.results.get('g1').durationMinutes, 15)
  assert.equal(firstRun.results.get('g2').durationMinutes, 15)
  assert.equal(firstRun.results.get('g3').durationMinutes, 25)
  assert.equal(firstRun.results.get('g4').status, 'missing_address')

  const secondRun = await calculateTravelTimesForGames({
    origin,
    games,
    mode: 'bike',
    maxMinutes: 30,
    fetchImpl: mockFetch,
    storage,
    minIntervalMs: 0
  })

  assert.equal(osrmCalls, 1) // Second run served from cache with 0 API calls
  assert.equal(secondRun.results.get('g1').durationMinutes, 15)
})

test('routes public transit via Transitous and degrades gracefully on rate limits', async () => {
  const storage = createMemoryStorage()
  clearTravelCaches(storage)

  const origin = { latitude: 52.5219, longitude: 13.4132 }
  const games = [
    { id: 't1', date: '2026-12-19T10:00:00Z', coordinates: { latitude: 52.501, longitude: 13.38 }, venue: 'Halle Mitte' }
  ]

  const transitFetch = async () => jsonResponse({
    itineraries: [
      { duration: 1620, transfers: 1 },
      { duration: 2100, transfers: 2 }
    ]
  })

  const transitResult = await calculateTravelTimesForGames({
    origin,
    games,
    mode: 'transit',
    maxMinutes: 45,
    fetchImpl: transitFetch,
    storage,
    transitIntervalMs: 0
  })

  assert.equal(transitResult.rateLimited, false)
  assert.equal(transitResult.results.get('t1').durationMinutes, 27)
  assert.equal(transitResult.results.get('t1').estimated, false)

  clearTravelCaches(storage)
  const rateLimitedFetch = async () => jsonResponse({}, 429)
  const degraded = await calculateTravelTimesForGames({
    origin,
    games,
    mode: 'car',
    maxMinutes: 45,
    fetchImpl: rateLimitedFetch,
    storage,
    minIntervalMs: 0
  })

  assert.equal(degraded.rateLimited, true)
  assert.equal(degraded.estimatedCount, 1)
  assert.equal(degraded.results.get('t1').estimated, true)
  assert.ok(Number.isFinite(degraded.results.get('t1').durationMinutes))
})
