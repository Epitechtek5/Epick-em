import { GAME_A, jsonResponse, routeFetch, signInAs } from '@/test/render'
import { saveGallery } from './games/gallery'
import { readPicture, savePicture } from './pictures'

describe('Images', () => {
  it.each(['text/plain', 'image/svg+xml', 'image/gif'])('refuse le type %s', async (type) => {
    await expect(readPicture(new File(['A'], 'a.png', { type }))).rejects.toThrow('Invalid image')
  })

  it('accepte les trois formats et refuse les fichiers vides', async () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
      await expect(readPicture(new File(['A'], 'picture', { type }))).resolves.toEqual({ data_url: `data:${type};base64,QQ==` })
    }
    await expect(readPicture(new File([], 'empty.png', { type: 'image/png' }))).rejects.toThrow()
  })

  it('ignore les valeurs inchangées et rejette les identifiants invalides avant envoi', async () => {
    const fetchMock = routeFetch(() => jsonResponse(500))
    await savePicture('teams', GAME_A.id, undefined)
    await expect(savePicture('users', 'invalid', null)).rejects.toThrow('HTTP 404')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('déplace les fichiers des jeux avant de retirer les anciens emplacements', async () => {
    signInAs('admin')
    const prefix = `/pictures/games/${GAME_A.id}?slot=`
    const input = [prefix + 0, prefix + 2, prefix + 4]
    const file = { data_url: 'data:image/jpeg;base64,QQ==' }
    const fetchMock = routeFetch((_, init) => init.method === 'GET' ? jsonResponse(200, file) : jsonResponse(204))
    await saveGallery(GAME_A.id, input, [input[0], input[2]])
    expect(fetchMock.mock.calls.map(([url, init]) => [init.method, url])).toEqual([
      ['GET', '/api' + prefix + 4],
      ['PUT', '/api' + prefix + 1],
      ['DELETE', '/api' + prefix + 2],
      ['DELETE', '/api' + prefix + 4],
    ])
    expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toEqual(file)
  })

  it('supprime les images historiques du jeu sur demande explicite', async () => {
    signInAs('admin')
    const fetchMock = routeFetch(() => jsonResponse(204))
    await saveGallery(GAME_A.id, GAME_A.images, [])
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE')
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/pictures/games/${GAME_A.id}?slot=0`)
  })

  it('préserve les images quand la lecture préalable échoue', async () => {
    signInAs('admin')
    const old = `/pictures/games/${GAME_A.id}?slot=2`
    const fetchMock = routeFetch(() => jsonResponse(204))
    await expect(saveGallery(GAME_A.id, [old], [old, { data_url: 'data:image/png;base64,QQ==' }])).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1].method).toBe('GET')
  })

  it('refuse de charger une image étrangère dans une galerie', async () => {
    const fetchMock = routeFetch(() => jsonResponse(500))
    await expect(saveGallery(GAME_A.id, [], ['https://example.com/image.jpg'])).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
