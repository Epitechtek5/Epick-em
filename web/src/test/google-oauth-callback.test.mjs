import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

const publicDir = resolve(import.meta.dirname, '../../public')
const page = readFileSync(resolve(publicDir, 'google-oauth-callback.html'), 'utf8')
const script = readFileSync(resolve(publicDir, 'google-oauth-callback.js'), 'utf8')
const callbackUrl = 'http://localhost:3000/auth/google/callback'
const intentSuffix = '#Intent;scheme=epickem;package=com.epickem.mobile;end'

function renderCallback(url, userAgent = 'Chrome on Android', storage = new Map()) {
  document.body.innerHTML = page
  const replaceState = vi.fn()
  const navigate = vi.fn()
  const location = new URL(url)
  location.replace = navigate
  runInNewContext(script, {
    document,
    history: { replaceState },
    location,
    navigator: { userAgent },
    sessionStorage: {
      setItem: (key, value) => storage.set(key, value),
      getItem: (key) => storage.get(key),
      removeItem: (key) => storage.delete(key),
    },
    URL,
    URLSearchParams,
  })
  return { link: document.getElementById('open-app'), replaceState, navigate }
}

it('sends only the encoded code and state to the Epick’em Android package', () => {
  const { link, replaceState } = renderCallback(`${callbackUrl}?state=state&code=a%26b&scope=extra`)

  expect(replaceState).toHaveBeenCalledWith(null, '', '/auth/google/callback')
  expect(link.hidden).toBe(false)
  expect(link.getAttribute('href')).toBe(`intent:///auth/google/callback?state=state&code=a%26b${intentSuffix}`)
})

it('starts Google and returns automatically only when the same tab receives its state', () => {
  const storage = new Map()
  const authorize = `https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=${encodeURIComponent(callbackUrl)}&state=state&code_challenge_method=S256`
  const launch = renderCallback(`${callbackUrl}#authorize=${encodeURIComponent(authorize)}`, undefined, storage)
  expect(launch.navigate).toHaveBeenCalledExactlyOnceWith(authorize)

  const unrelated = renderCallback(`${callbackUrl}?state=unrelated&code=code`, undefined, storage)
  expect(unrelated.navigate).not.toHaveBeenCalled()
  const matching = renderCallback(`${callbackUrl}?state=state&code=code`, undefined, storage)
  expect(matching.navigate).toHaveBeenCalledExactlyOnceWith('epickem:///auth/google/callback?state=state&code=code')
  expect(matching.link.hidden).toBe(false)
  expect(matching.link.getAttribute('href')).toBe('epickem:///auth/google/callback?state=state&code=code')
  const replay = renderCallback(`${callbackUrl}?state=state&code=code`, undefined, storage)
  expect(replay.navigate).not.toHaveBeenCalled()
})

it.each([
  'https://other.example/o/oauth2/v2/auth',
  'https://accounts.google.com/other',
])('does not navigate to an unrecognized authorization URL %s', (url) => {
  const { navigate } = renderCallback(`${callbackUrl}#authorize=${encodeURIComponent(url)}`)
  expect(navigate).not.toHaveBeenCalled()
})

it('returns Google cancellation to the app', () => {
  const { link } = renderCallback(`${callbackUrl}?state=state&error=access_denied`)

  expect(link.getAttribute('href')).toBe(`intent:///auth/google/callback?state=state&error=access_denied${intentSuffix}`)
})

it.each([
  [`${callbackUrl}?state=state&code=code`, 'Chrome on Windows'],
  ['https://localhost/auth/google/callback?state=state&code=code', 'Chrome on Android'],
  ['http://example.test/auth/google/callback?state=state&code=code', 'Chrome on Android'],
  [`${callbackUrl}?state=state&state=duplicate&code=code`, 'Chrome on Android'],
  [`${callbackUrl}?state=state&code=code&error=access_denied`, 'Chrome on Android'],
  [`${callbackUrl}?state=state`, 'Chrome on Android'],
])('does not open the app for %s on %s', (url, userAgent) => {
  const { link } = renderCallback(url, userAgent)

  expect(link.hidden).toBe(true)
  expect(link.hasAttribute('href')).toBe(false)
})
