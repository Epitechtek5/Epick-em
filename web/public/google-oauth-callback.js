(() => {
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ||
    location.pathname !== '/auth/google/callback'
  ) return

  const androidAppCallback = location.protocol === 'http:' && /\bAndroid\b/.test(navigator.userAgent)
  const pendingStateKey = 'epickem-google-auth-tab-state'
  const returnUrl = `${location.origin}${location.pathname}`
  const search = location.search
  const query = new URLSearchParams(search)
  const launch = new URLSearchParams(location.hash.slice(1)).getAll('authorize')
  history.replaceState(null, '', location.pathname)

  if (androidAppCallback && !search && launch.length === 1) {
    let authorization
    try { authorization = new URL(launch[0]) } catch { return }
    const state = authorization.searchParams.get('state')
    if (
      authorization.origin !== 'https://accounts.google.com' ||
      authorization.pathname !== '/o/oauth2/v2/auth' ||
      authorization.username || authorization.password || authorization.hash ||
      authorization.searchParams.get('redirect_uri') !== returnUrl ||
      authorization.searchParams.get('code_challenge_method') !== 'S256' ||
      !state
    ) return

    try { sessionStorage.setItem(pendingStateKey, state) } catch { /* The manual link still works. */ }
    location.replace(authorization.href)
    return
  }

  const states = query.getAll('state')
  const codes = query.getAll('code')
  const errors = query.getAll('error')
  const hasCode = codes.length === 1 && codes[0] && errors.length === 0
  const hasError = errors.length === 1 && errors[0] && codes.length === 0
  if (states.length !== 1 || !states[0] || (!hasCode && !hasError)) return

  const callback = new URLSearchParams({ state: states[0] })
  if (hasCode) callback.set('code', codes[0])
  else callback.set('error', errors[0])

  // On Android Chrome, the same loopback URI can also belong to a web sign-in.
  // Leave the pending state untouched for the web callback to consume once.
  let startedOnWeb = false
  try {
    const webPending = JSON.parse(sessionStorage.getItem('epickem.oauth') ?? 'null')
    startedOnWeb = webPending?.state === states[0]
  } catch { /* The native flow stores its state separately. */ }
  if (!androidAppCallback || startedOnWeb) {
    location.replace(`/auth/google/web-callback?${callback}`)
    return
  }

  const link = document.getElementById('open-app')
  const path = `/auth/google/callback?${callback}`
  link.href = `intent://${path}#Intent;scheme=epickem;package=com.epickem.mobile;end`
  link.hidden = false
  document.getElementById('status').textContent = 'Open the app to finish Google sign-in.'

  let startedInAuthTab = false
  try {
    startedInAuthTab = sessionStorage.getItem(pendingStateKey) === states[0]
    if (startedInAuthTab) sessionStorage.removeItem(pendingStateKey)
  } catch { /* The manual link still works. */ }
  if (startedInAuthTab) {
    link.href = `epickem://${path}`
    location.replace(link.href)
  }
})()
