import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FILTER_STORAGE_KEY,
  clearPersistedFilterState,
  createDefaultFilterState,
  loadPersistedFilterState,
  savePersistedFilterState
} from '../src/utils/filterPersistence.js'

function createMemoryStorage() {
  const store = new Map()
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  }
}

test('saves and restores full filter state including travel settings and time exclusions', () => {
  const storage = createMemoryStorage()
  const stateToSave = {
    search: 'Berlin',
    selectedRadiusKm: 35,
    sortBy: 'travelTime',
    sortDirection: 'ASC',
    filters: {
      ...createDefaultFilterState(),
      source: 'TeamSL',
      date: 'Datumsbereich',
      dateFrom: '2026-12-18',
      dateTo: '2026-12-22',
      timeFrom: '10:00',
      timeTo: '19:00',
      excludedTimeSlots: [
        { id: 'slot-1', scope: 'weekday', weekday: 6, date: '', from: '09:00', to: '12:00' },
        { id: 'slot-2', scope: 'date', weekday: null, date: '2026-12-19', from: '14:00', to: '16:00' }
      ],
      leagueTypes: ['Herren', 'Jugend'],
      leagues: ['Oberliga Herren'],
      venue: ['Max-Schmeling-Halle'],
      licenses: ['LSE', 'LSE+'],
      atRiskOnly: true,
      travelFilter: {
        enabled: true,
        address: 'Alexanderplatz 1, Berlin',
        origin: { latitude: 52.5219, longitude: 13.4132, label: 'Alexanderplatz, Berlin' },
        mode: 'transit',
        maxMinutes: 40
      }
    }
  }

  assert.equal(savePersistedFilterState(stateToSave, { storage }), true)

  const restored = loadPersistedFilterState({ storage, today: '2026-12-16' })
  assert.equal(restored.search, 'Berlin')
  assert.equal(restored.selectedRadiusKm, 35)
  assert.equal(restored.sortBy, 'travelTime')
  assert.deepEqual(restored.filters.licenses, ['LSE', 'LSE+'])
  assert.deepEqual(restored.filters.leagueTypes, ['Herren', 'Jugend'])
  assert.deepEqual(restored.filters.leagues, ['Oberliga Herren'])
  assert.equal(restored.filters.timeFrom, '10:00')
  assert.equal(restored.filters.timeTo, '19:00')
  assert.equal(restored.filters.excludedTimeSlots.length, 2)
  assert.equal(restored.filters.travelFilter.enabled, true)
  assert.equal(restored.filters.travelFilter.mode, 'transit')
  assert.equal(restored.filters.travelFilter.maxMinutes, 40)
  assert.equal(restored.filters.travelFilter.origin.latitude, 52.5219)

  assert.equal(clearPersistedFilterState({ storage }), true)
  assert.equal(storage.getItem(FILTER_STORAGE_KEY), null)
})

test('drops expired dates and gracefully recovers from malformed storage payloads', () => {
  const storage = createMemoryStorage()
  storage.setItem(FILTER_STORAGE_KEY, '{broken json')
  const recovered = loadPersistedFilterState({ storage, today: '2026-12-16' })
  assert.equal(recovered.filters.date, 'Alle Termine')
  assert.deepEqual(recovered.filters.licenses, [])

  savePersistedFilterState({
    search: '',
    selectedRadiusKm: 999,
    sortBy: 'distance',
    sortDirection: 'DESC',
    filters: {
      ...createDefaultFilterState(),
      date: 'Bestimmtes Datum',
      dateValue: '2026-12-10',
      nearbyOnly: true,
      excludedTimeSlots: [
        { id: 'old', scope: 'date', weekday: null, date: '2026-12-10', from: '10:00', to: '12:00' },
        { id: 'keep', scope: 'weekday', weekday: 0, date: '', from: '08:00', to: '10:00' }
      ],
      travelFilter: {
        enabled: true,
        address: 'Unresolved',
        origin: null,
        mode: 'invalid',
        maxMinutes: 999
      }
    }
  }, { storage })

  const sanitized = loadPersistedFilterState({ storage, today: '2026-12-16' })
  assert.equal(sanitized.filters.date, 'Alle Termine')
  assert.equal(sanitized.filters.dateValue, '')
  assert.equal(sanitized.filters.nearbyOnly, false)
  assert.equal(sanitized.selectedRadiusKm, 100)
  assert.equal(sanitized.sortBy, 'date')
  assert.equal(sanitized.filters.excludedTimeSlots.length, 1)
  assert.equal(sanitized.filters.excludedTimeSlots[0].id, 'keep')
  assert.equal(sanitized.filters.travelFilter.enabled, false)
  assert.equal(sanitized.filters.travelFilter.mode, 'car')
  assert.equal(sanitized.filters.travelFilter.maxMinutes, 120)
})
