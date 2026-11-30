// Audit d'accessibilité du web dans un vrai navigateur (Chromium) : axe-core (contraste compris),
// parcours au clavier scripté, reflow à 320 px et captures d'écran.
//
// Ne remplace ni un lecteur d'écran ni un testeur humain : voir docs/accessibilite/audit.md.
// Vise une plateforme de démonstration locale (`make demo`), jamais la production.
//
//   mkdir /tmp/a11y && cd /tmp/a11y && npm init -y && npm i playwright-core axe-core
//   npx playwright-core install chromium
//   NODE_PATH=/tmp/a11y/node_modules node <dépôt>/scripts/accessibilite/audit-web.mjs
//
// Variables : BASE_URL (http://localhost:3000), OUT (résultat JSON), SHOTS (dossier de captures).
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const require = createRequire(path.join(process.env.NODE_PATH ?? process.cwd(), 'noop.js'))
const { chromium } = require('playwright-core')
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')

const BASE = process.env.BASE_URL ?? 'http://localhost:3000'
const OUT = process.env.OUT ?? 'audit-web.json'
const SHOTS = process.env.SHOTS
const ADMIN = { email: 'seed_admin@example.test', password: 'Password1234!' }
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(BASE)) throw new Error('URL locale uniquement')
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

async function api(route, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${BASE}/api${route}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) throw new Error(`${method} ${route} : ${response.status}`)
  return response.status === 204 ? null : response.json()
}

// Écrans audités : les identifiants viennent des données de démonstration.
async function screens() {
  const { access_token: token } = await api('/login', { method: 'POST', body: ADMIN })
  const tournaments = await api('/tournaments?limit=100', { token })
  const named = (text) => tournaments.find((t) => t.name.includes(text))
  const list = [
    { name: 'connexion', path: '/login', guest: true },
    { name: 'inscription', path: '/register', guest: true },
    { name: 'mot-de-passe-oublie', path: '/forgot-password', guest: true },
    { name: 'tournois-publics', path: '/public/tournaments', guest: true },
    { name: 'accessibilite', path: '/accessibility', guest: true },
    { name: 'accueil', path: '/app' },
    { name: 'compte', path: '/account' },
    { name: 'jeux', path: '/games' },
    { name: 'statistiques', path: '/stats' },
    { name: 'equipes', path: '/teams' },
    { name: 'invitations', path: '/invitations' },
    { name: 'tournois', path: '/tournaments' },
    { name: 'creation-tournoi', path: '/tournaments/new' },
    { name: 'import-tournois', path: '/tournaments/transfer' },
  ]
  for (const [label, text] of [['elimination', 'ingle'], ['double', 'ouble'], ['poules', 'TFT'], ['suisse', 'wiss']]) {
    const tournament = named(text)
    if (!tournament) continue
    list.push({ name: `tournoi-${label}`, path: `/tournaments/${tournament.id}` })
    if (label === 'elimination') list.push({ name: 'tournoi-public', path: `/public/tournaments/${tournament.id}`, guest: true })
    const [step] = await api(`/tournaments/${tournament.id}/steps`, { token })
    if (!step) continue
    const base = `/tournaments/${tournament.id}/steps/${step.id}`
    list.push({ name: `etape-${label}`, path: base })
    if (label === 'elimination' || label === 'double') list.push({ name: `tableau-${label}`, path: `${base}/bracket` })
    const matches = await api(`${base}/matches`, { token })
    if (matches[0]) list.push({ name: `match-${label}`, path: `${base}/matches/${matches[0].id}` })
  }
  return list
}

async function signIn(page) {
  await page.goto(`${BASE}/login`)
  await page.locator('input[type=text], input[type=email], input[name=username]').first().fill(ADMIN.email)
  await page.locator('input[type=password]').first().fill(ADMIN.password)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app')
}

async function ready(page, route) {
  await page.goto(BASE + route)
  await page.locator('h1').first().waitFor({ timeout: 15000 })
  await page.waitForLoadState('networkidle')
  // Les transitions de couleur ne doivent pas fausser la mesure du contraste.
  await page.waitForTimeout(400)
}

async function axe(page) {
  await page.evaluate(AXE)
  const result = await page.evaluate(
    (tags) => window.axe.run(document, { runOnly: { type: 'tag', values: tags } }),
    TAGS,
  )
  const brief = (items) =>
    items.map((v) => ({
      rule: v.id,
      impact: v.impact,
      count: v.nodes.length,
      examples: v.nodes.slice(0, 4).map((n) => ({
        target: n.target.join(' '),
        detail: (n.any[0] ?? n.all[0] ?? n.none[0])?.message?.slice(0, 260),
      })),
    }))
  return { violations: brief(result.violations), incomplete: brief(result.incomplete), passes: result.passes.length }
}

// Parcourt la page avec Tab : chaque arrêt doit être visible, nommé et porter un focus visible.
async function tabThrough(page, max = 150) {
  await page.evaluate(() => {
    document.activeElement?.blur()
    window.scrollTo(0, 0)
  })
  const stops = []
  const seen = new Set()
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab')
    await page.waitForTimeout(40)
    const stop = await page.evaluate(() => {
      const el = document.activeElement
      if (!el || el === document.body) return null
      el.dataset.a11yStop ??= String(Math.random())
      // Le focus est visible si le rendu change quand on le retire (contour, ombre ou bordure).
      const look = () => {
        const s = getComputedStyle(el)
        return [s.outlineStyle, s.outlineWidth, s.boxShadow, s.borderColor, s.backgroundColor, s.position, s.clipPath].join('|')
      }
      const focused = look()
      const transition = el.style.transition
      el.style.transition = 'none'
      el.blur()
      const blurred = look()
      el.focus({ preventScroll: true })
      el.style.transition = transition
      const box = el.getBoundingClientRect()
      const header = document.querySelector('header')?.getBoundingClientRect()
      return {
        id: el.dataset.a11yStop,
        tag: el.tagName.toLowerCase(),
        name: (el.getAttribute('aria-label') || el.labels?.[0]?.textContent || el.textContent || el.title || '').trim().slice(0, 60),
        visible: box.width > 0 && box.height > 0,
        focusVisible: focused !== blurred || el.tabIndex === -1,
        // Masqué (WCAG 2.4.11) : sous l'en-tête collant, et ce n'est pas lui qu'on voit à sa place.
        hiddenByHeader: Boolean(
          header &&
            !el.closest('header') &&
            box.bottom <= header.bottom &&
            box.top >= 0 &&
            header.top <= 0 &&
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('header'),
        ),
      }
    })
    if (!stop) break
    // Les champs date ont plusieurs arrêts internes : rester sur le même élément n'est pas un piège.
    if (stop.id === stops.at(-1)?.id) continue
    if (seen.has(stop.id)) return { stops, loopedOn: stops.findIndex((s) => s.id === stop.id) }
    seen.add(stop.id)
    stops.push(stop)
  }
  return { stops, loopedOn: null }
}

const browser = await chromium.launch()
const list = await screens()
const report = { date: new Date().toISOString(), browser: `Chromium ${browser.version()}`, tags: TAGS, screens: [], keyboard: [], dialogs: [], reflow: [] }

for (const scheme of ['light', 'dark']) {
  const options = { colorScheme: scheme, locale: 'fr-FR', viewport: { width: 1280, height: 900 } }
  const guest = await (await browser.newContext(options)).newPage()
  const user = await (await browser.newContext(options)).newPage()
  await signIn(user)
  for (const screen of list) {
    const page = screen.guest ? guest : user
    await ready(page, screen.path)
    report.screens.push({ screen: screen.name, scheme, lang: await page.evaluate(() => document.documentElement.lang), ...(await axe(page)) })
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${screen.name}-${scheme}.png`) })
    if (scheme === 'light') {
      const { stops, loopedOn } = await tabThrough(page)
      report.keyboard.push({
        screen: screen.name,
        stops: stops.length,
        trap: loopedOn !== null && loopedOn > 0,
        first: stops[0]?.name,
        unnamed: stops.filter((s) => !s.name).map((s) => s.tag),
        invisible: stops.filter((s) => !s.visible).map((s) => s.name || s.tag),
        noFocusStyle: stops.filter((s) => !s.focusVisible).map((s) => s.name || s.tag),
        hiddenByHeader: stops.filter((s) => s.hiddenByHeader).map((s) => s.name || s.tag),
      })
    }
  }
  if (scheme === 'light') {
    // Lien d'évitement : premier arrêt, il amène le focus au contenu principal.
    await ready(user, '/tournaments')
    await user.keyboard.press('Tab')
    await user.keyboard.press('Enter')
    report.skipLink = await user.evaluate(() => document.activeElement?.id)
    // Navigation interne : le focus revient au contenu.
    await user.locator('header nav a[href="/teams"]').click()
    await user.waitForTimeout(300)
    report.routeFocus = await user.evaluate(() => document.activeElement?.id)
    // Boîte de dialogue : focus à l'intérieur, piégé, Échap la ferme et rend le focus.
    const draft = list.find((s) => s.name === 'tournoi-elimination')
    await ready(user, draft.path)
    const triggers = user.locator('main button:visible')
    for (let i = 0; i < (await triggers.count()); i++) {
      const trigger = triggers.nth(i)
      if (!(await trigger.isEnabled()) || !/suppr|annuler le tournoi|copier|dupliquer/i.test((await trigger.textContent()) ?? '')) continue
      const label = (await trigger.textContent())?.trim()
      await trigger.focus()
      await user.keyboard.press('Enter')
      await user.waitForTimeout(400)
      const dialog = '[role=dialog],[role=alertdialog]'
      const opened = (await user.locator(dialog).count()) > 0
      if (!opened) continue
      let inside = true
      for (let n = 0; n < 12; n++) {
        await user.keyboard.press('Tab')
        inside &&= await user.evaluate((d) => Boolean(document.activeElement?.closest(d)), dialog)
      }
      await user.keyboard.press('Escape')
      await user.waitForTimeout(400)
      report.dialogs.push({
        trigger: label,
        trapped: inside,
        closedByEscape: (await user.locator(dialog).count()) === 0,
        focusReturned: await trigger.evaluate((el) => document.activeElement === el),
      })
    }
  }
}

// Reflow (WCAG 1.4.10) : pas de défilement horizontal de la page à 320 px de large.
const narrow = { viewport: { width: 320, height: 700 }, locale: 'fr-FR' }
const guest = await (await browser.newContext(narrow)).newPage()
const user = await (await browser.newContext(narrow)).newPage()
await signIn(user)
for (const screen of list) {
  const page = screen.guest ? guest : user
  await ready(page, screen.path)
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  report.reflow.push({ screen: screen.name, scrollWidth: width, ok: width <= 320 })
}
await browser.close()

writeFileSync(OUT, JSON.stringify(report, null, 1) + '\n')
const total = report.screens.reduce((n, s) => n + s.violations.length, 0)
console.log(`${report.screens.length} rendus, ${total} violation(s) axe ; détail dans ${OUT}`)
