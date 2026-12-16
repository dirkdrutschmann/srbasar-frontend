import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  detectLeagueType,
  formatTimeSlotLabel,
  getAvailableLicenseOptions,
  getDateRangeForDateFilter,
  isGameExcludedBySlot,
  matchesDateFilter,
  matchesExcludedTimeSlots,
  matchesLeagueFilter,
  matchesLeagueTypeFilter,
  matchesLicenseFilter,
  matchesTimeWindow,
  matchesTravelTimeFilter,
  needsClientSideFiltering,
  parseLicenseTokens
} from '../src/utils/gameFilters.js'

test('parses composite licenses and matches exact license tokens without false positives', () => {
  assert.deepEqual(parseLicenseTokens('LSE+,LSD'), ['LSE+', 'LSD'])
  assert.deepEqual(parseLicenseTokens('LSE+ | LSD'), ['LSE+', 'LSD'])
  assert.deepEqual(parseLicenseTokens('Nicht angegeben'), [])
  assert.deepEqual(
    getAvailableLicenseOptions(['LSD', 'LSE+,LSD', 'LSE', 'LSC']),
    ['LSE', 'LSE+', 'LSD', 'LSC']
  )

  const lseGame = { license: 'LSE' }
  const lsePlusGame = { license: 'LSE+' }
  const comboGame = { license: 'LSE+,LSD' }
  const ballersGame = { license: null }

  assert.equal(matchesLicenseFilter(lseGame, ['LSE']), true)
  assert.equal(matchesLicenseFilter(lsePlusGame, ['LSE']), false)
  assert.equal(matchesLicenseFilter(comboGame, ['LSE']), false)
  assert.equal(matchesLicenseFilter(comboGame, ['LSE+']), true)
  assert.equal(matchesLicenseFilter(comboGame, ['LSD']), true)
  assert.equal(matchesLicenseFilter(ballersGame, ['LSE']), false)
  assert.equal(matchesLicenseFilter(ballersGame, []), true)
})

test('classifies league types accurately across Herren, Damen, Jugend and Sonstige', () => {
  assert.equal(detectLeagueType('Regionalliga Herren'), 'Herren')
  assert.equal(detectLeagueType('2. RLH Nord'), 'Herren')
  assert.equal(detectLeagueType('Oberliga Damen'), 'Damen')
  assert.equal(detectLeagueType('LLD Gruppe A'), 'Damen')
  assert.equal(detectLeagueType('Landesliga U18'), 'Jugend')
  assert.equal(detectLeagueType('Mädchen U14 Oberliga'), 'Jugend')
  assert.equal(detectLeagueType('U20 Bezirksliga'), 'Jugend')
  assert.equal(detectLeagueType('NBBL Hauptrunde'), 'Jugend')
  assert.equal(detectLeagueType('U12 Tour'), 'Jugend')
  assert.equal(detectLeagueType('Freizeit Mixed'), 'Sonstige')

  assert.equal(matchesLeagueTypeFilter({ league: 'Oberliga Damen' }, ['Damen']), true)
  assert.equal(matchesLeagueTypeFilter({ league: 'Oberliga Damen' }, ['Herren', 'Jugend']), false)
  assert.equal(matchesLeagueFilter({ league: 'Oberliga Damen' }, ['Oberliga Damen', 'Bezirksliga Herren']), true)
})

test('filters games by specific dates, date ranges and kickoff time windows', () => {
  const saturdayMorning = { date: '2026-09-12T08:00:00Z', time: '10:00' } // 10:00 Europe/Berlin (CEST)
  const saturdayEvening = { date: '2026-09-12T17:30:00Z', time: '19:30' } // 19:30 Europe/Berlin (CEST)
  const sundayAfternoon = { date: '2026-09-13T12:30:00Z', time: '14:30' } // 14:30 Europe/Berlin (CEST)

  assert.deepEqual(
    getDateRangeForDateFilter({ date: 'Datumsbereich', dateFrom: '2026-09-15', dateTo: '2026-09-12' }),
    { dateFrom: '2026-09-12', dateTo: '2026-09-15' }
  )

  assert.equal(matchesDateFilter(saturdayMorning, { date: 'Bestimmtes Datum', dateValue: '2026-09-12' }), true)
  assert.equal(matchesDateFilter(sundayAfternoon, { date: 'Bestimmtes Datum', dateValue: '2026-09-12' }), false)
  assert.equal(matchesDateFilter(sundayAfternoon, { date: 'Datumsbereich', dateFrom: '2026-09-12', dateTo: '2026-09-14' }), true)

  assert.equal(matchesTimeWindow(saturdayMorning, '09:00', '15:00'), true)
  assert.equal(matchesTimeWindow(saturdayEvening, '09:00', '15:00'), false)
  assert.equal(matchesTimeWindow(saturdayEvening, '18:00', ''), true)
  assert.equal(matchesTimeWindow(saturdayMorning, '', '11:00'), true)
})

test('excludes games falling into blocked-out daily, weekday, specific-date or overlapping slots', () => {
  const saturdayMorning = { date: '2026-09-12T08:30:00Z', time: '10:30' } // Sat 10:30 Berlin
  const sundayAfternoon = { date: '2026-09-13T12:30:00Z', time: '14:30' } // Sun 14:30 Berlin
  const tournament = { date: '2026-09-12T08:00:00Z', time: '10:00–13:30' } // Sat 10:00-13:30 Berlin

  const dailyLunchSlot = { id: '1', scope: 'all', weekday: null, date: '', from: '12:00', to: '14:00' }
  const satTrainingSlot = { id: '2', scope: 'weekday', weekday: 6, date: '', from: '09:00', to: '12:00' }
  const fullSundayBlock = { id: '3', scope: 'date', weekday: null, date: '2026-09-13', from: '', to: '' }

  assert.equal(isGameExcludedBySlot(saturdayMorning, satTrainingSlot), true)
  assert.equal(isGameExcludedBySlot(sundayAfternoon, satTrainingSlot), false)
  assert.equal(isGameExcludedBySlot(sundayAfternoon, fullSundayBlock), true)
  assert.equal(isGameExcludedBySlot(tournament, dailyLunchSlot), true)

  assert.equal(matchesExcludedTimeSlots(saturdayMorning, [dailyLunchSlot]), true)
  assert.equal(matchesExcludedTimeSlots(saturdayMorning, [satTrainingSlot]), false)

  assert.equal(formatTimeSlotLabel(dailyLunchSlot), 'Täglich 12:00–14:00')
  assert.equal(formatTimeSlotLabel(satTrainingSlot), 'Sa 09:00–12:00')
  assert.equal(formatTimeSlotLabel(fullSundayBlock), '13.09.2026 ganztägig')
})

test('evaluates travel time threshold and client-side filtering mode accurately', () => {
  const activeTravel = { enabled: true, origin: { latitude: 52.52, longitude: 13.405 }, maxMinutes: 30 }

  assert.equal(matchesTravelTimeFilter({ status: 'ready', durationMinutes: 25 }, activeTravel), true)
  assert.equal(matchesTravelTimeFilter({ status: 'ready', durationMinutes: 35 }, activeTravel), false)
  assert.equal(matchesTravelTimeFilter({ status: 'missing_address', durationMinutes: null }, activeTravel), false)
  assert.equal(matchesTravelTimeFilter(null, activeTravel, { includePending: true }), true)
  assert.equal(matchesTravelTimeFilter(null, activeTravel, { includePending: false }), false)

  assert.equal(needsClientSideFiltering({ licenses: ['LSE'], leagues: [], leagueTypes: [], excludedTimeSlots: [] }), false)
  assert.equal(needsClientSideFiltering({ licenses: ['LSE', 'LSE+'], leagues: [], leagueTypes: [], excludedTimeSlots: [] }), true)
  assert.equal(needsClientSideFiltering({ licenses: [], leagues: [], leagueTypes: ['Damen'], excludedTimeSlots: [] }), true)
  assert.equal(needsClientSideFiltering({ licenses: [], leagues: [], leagueTypes: [], timeFrom: '10:00', excludedTimeSlots: [] }), true)
  assert.equal(needsClientSideFiltering({ licenses: [], leagues: [], leagueTypes: [], excludedTimeSlots: [], travelFilter: activeTravel }), true)
})
