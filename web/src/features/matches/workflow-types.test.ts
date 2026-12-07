import { describeValues, historicalScores } from './workflow-types'

const score = { participant_id: 'p1', rank: 1, stats: { kills: 12 } }

it('reads current and historical score snapshots and skips incomplete entries', () => {
  expect(historicalScores({ results: [score], participants: [] })).toEqual([score])
  expect(historicalScores({ participants: [null, {}, { stats: {} }, { participant_id: 'p2' }, score] })).toEqual([score])
  expect(historicalScores({ results: 'pending' })).toEqual([])
  expect(historicalScores(null)).toEqual([])
})

it('labels team totals and player stats with the game definitions and public identities', () => {
  const definitions = [
    { key: 'kills', name: 'Éliminations' },
    { key: 'map', name: 'Carte', options: [{ key: 'a', label: 'Arena' }] },
    { key: 'mvp', name: 'MVP', type: 'mvp' },
  ]
  expect(describeValues({
    total: { kills: 12, map: 'a', mvp: 'p1', unused: null },
    players: { p1: { kills: 10 }, p2: { kills: 2 }, p3: [], p4: null },
  }, definitions, { p1: 'Alice' })).toEqual([
    { label: 'Éliminations', value: '12' },
    { label: 'Carte', value: 'Arena' },
    { label: 'MVP', value: 'Alice' },
    { label: 'Alice · Éliminations', value: '10' },
    { label: '— · Éliminations', value: '2' },
  ])
  expect(describeValues({ mvp: 'deleted', legacy: 0 }, definitions, {})).toEqual([
    { label: 'MVP', value: '—' }, { label: 'legacy', value: '0' },
  ])
})
