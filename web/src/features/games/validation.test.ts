import { ApiError } from '@/lib/api/http'
import { changedGameFields, gameId, isGameId, validateGame } from './validation'

const ok = { name: 'Zelda', description: '' }

describe('validateGame', () => {
  it('accepte un jeu valide', () => {
    expect(validateGame(ok)).toEqual({})
  })

  it('nom : 1 à 64 caractères après trim', () => {
    expect(validateGame({ ...ok, name: '   ' }).name).toBeDefined()
    expect(validateGame({ ...ok, name: '' }).name).toBeDefined()
    expect(validateGame({ ...ok, name: ` ${'a'.repeat(64)} ` }).name).toBeUndefined()
    expect(validateGame({ ...ok, name: 'a'.repeat(65) }).name).toBeDefined()
  })

  it('compte les caractères Unicode, pas les unités UTF-16', () => {
    expect(validateGame({ ...ok, name: '🎮'.repeat(64) }).name).toBeUndefined()
    expect(validateGame({ ...ok, name: '🎮'.repeat(65) }).name).toBeDefined()
  })

  it('description : 2000 caractères maximum', () => {
    expect(validateGame({ ...ok, description: 'a'.repeat(2000) }).description).toBeUndefined()
    expect(validateGame({ ...ok, description: 'a'.repeat(2001) }).description).toBeDefined()
  })
})

describe('changedGameFields', () => {
  const original = { name: 'Zelda', description: 'd' }

  it('ne renvoie rien sans modification', () => {
    expect(changedGameFields(original, { ...original, name: ' Zelda ' })).toEqual({})
  })

  it('ne renvoie que les champs modifiés', () => {
    expect(changedGameFields(original, { ...original, description: 'nouveau' })).toEqual({ description: 'nouveau' })
    expect(changedGameFields(original, { ...original, name: ' Mario ' })).toEqual({ name: 'Mario' })
  })
})

describe('gameId', () => {
  it('valide les UUID', () => {
    expect(isGameId('11111111-1111-4111-8111-111111111111')).toBe(true)
    expect(isGameId('not-a-uuid')).toBe(false)
    expect(() => gameId('../etc')).toThrow(ApiError)
  })
})
