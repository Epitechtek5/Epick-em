// Rejoue dans un vrai navigateur la démonstration web lancée par `loadtest/demo-web.sh`
// (docs/demonstration-web.md) et compare ce qui est affiché à ce que l'API renvoie.
//
//   mkdir /tmp/demo-check && cd /tmp/demo-check && npm init -y && npm i playwright-core
//   npx playwright-core install chromium
//   NODE_PATH=/tmp/demo-check/node_modules node <dépôt>/scripts/demo/verify-web.mjs walkthrough
//   NODE_PATH=/tmp/demo-check/node_modules node <dépôt>/scripts/demo/verify-web.mjs projection charge1
//
// `walkthrough` : les cinq tournois (écran en direct, Pick'em, source) et le parcours au clavier.
// `projection <préfixe>` : à lancer avant la touche « c » ; projette le tournoi de charge dès sa
// création et mesure le délai entre la fin du match et le classement affiché.
//
// CHROME=/usr/bin/google-chrome évite le téléchargement de Chromium.
// Variables : BASE_URL (http://127.0.0.1:3100), TAG (demo), SHOTS (dossier de captures).
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

const require = createRequire(path.join(process.env.NODE_PATH ?? process.cwd(), 'noop.js'))
const { chromium } = require('playwright-core')

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3100'
const TAG = process.env.TAG ?? 'demo'
const SHOTS = process.env.SHOTS
const PASSWORD = 'Simulated-Pass-2026'
const LIMIT = 8 // lignes de classement projetées (DASHBOARD_LIMIT)
const [mode = 'walkthrough', loadTag = 'charge1'] = process.argv.slice(2)

if (!/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(BASE)) throw new Error('URL locale uniquement')
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const failures = []
function check(label, ok, detail = '') {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` : ${detail}` : ''}`)
  if (!ok) failures.push(label)
}

let token
async function api(route, body) {
  const response = await fetch(`${BASE}/api${route}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) throw new Error(`${route} : ${response.status}`)
  return response.json()
}

async function signIn(page, email) {
  await page.goto(`${BASE}/login`)
  await page.locator('input[type=text], input[type=email], input[name=username]').first().fill(email)
  await page.locator('input[type=password]').first().fill(PASSWORD)
  await page.keyboard.press('Enter')
  await page.waitForURL('**/app')
}

const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null)

// Classement des spectateurs affiché par l'écran en direct : « pseudo points ».
const shownRanking = (page) =>
  page.locator('section[aria-labelledby=live-rankings-title] tbody tr').evaluateAll((rows) =>
    rows.map((row) => {
      const name = row.querySelector('th .break-words')?.firstChild?.textContent?.trim() ?? ''
      return `${name} ${Number(row.lastElementChild.textContent.replace(/[^\d.,-]/g, '').replace(',', '.'))}`
    }),
  )
const served = async (id) => (await api(`/tournaments/${id}/leaderboard?limit=${LIMIT}`)).map((row) => `${row.username} ${row.points}`)

async function openLive(page, id) {
  await page.goto(`${BASE}/live?tournament=${id}`)
  await page.locator('#live-competition-title').waitFor()
}

async function tabTo(page, locator, max = 80) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab')
    if (await locator.evaluate((el) => el === document.activeElement)) return i + 1
  }
  return 0
}

async function walkthrough(page) {
  // La ligue fictive hors ligne, toujours jouée par le simulateur, ne compte pas parmi les cinq.
  const tournaments = (await api('/tournaments?limit=100')).filter((t) => t.name.includes(TAG) && !t.name.startsWith('Ligue simulée'))
  check('cinq tournois', tournaments.length === 5, tournaments.map((t) => t.name).join(' | '))
  let imports = 0
  for (const tournament of tournaments) {
    const { id, name } = tournament
    await openLive(page, id)
    await page.waitForLoadState('networkidle')
    const [shown, expected] = [await shownRanking(page), await served(id)]
    check(`${name} : classement projeté = serveur`, expected.length > 0 && shown.join() === expected.join(), shown[0])
    await shot(page, `direct-${tournaments.indexOf(tournament) + 1}`)

    const source = await fetch(`${BASE}/api/tournaments/${id}/source`, { headers: { authorization: `Bearer ${token}` } })
    if (source.status === 404) continue
    imports += 1
    await page.goto(`${BASE}/tournaments/${id}`)
    const original = page.getByRole('link', { name: /Page d’origine/ })
    await original.waitFor({ timeout: 15000 }).catch(() => undefined)
    const href = (await original.count()) > 0 ? await original.first().getAttribute('href') : null
    check(`${name} : page d'origine`, /^https:\/\/www\.start\.gg\//.test(href ?? ''), href ?? 'aucun lien')
    await shot(page, `source-${imports}`)

    const [question] = await api(`/tournaments/${id}/pickem`)
    check(`${name} : Pick'em résolu`, question?.status === 'resolved', question?.status)
    await page.goto(`${BASE}/tournaments/${id}/pickem`)
    const card = page.locator(`#question-${question?.id}`)
    await card.waitFor()
    const people = await api(`/tournaments/${id}/participants`)
    const winners = question.correct_answer.participant_ids ?? [question.correct_answer.participant_id]
    const names = people.filter((p) => winners.includes(p.id)).map((p) => p.display_name)
    const text = await card.innerText()
    check(`${name} : bonne réponse affichée`, names.length > 0 && names.every((n) => text.includes(n)), names.join(', '))
    await shot(page, `pickem-${imports}`)
  }
  check('deux imports distincts', imports === 2, String(imports))

  // Parcours au clavier seul : choisir un tournoi, passer en plein écran, suivre un match, sortir.
  await page.goto(`${BASE}/live?tournament=${tournaments[0].id}`)
  await page.locator('#live-competition-title').waitFor()
  await page.waitForLoadState('networkidle')
  await page.evaluate(() => document.activeElement?.blur())
  const select = page.getByLabel('Tournoi affiché')
  check('clavier : liste des tournois atteinte', (await tabTo(page, select)) > 0)
  const before = page.url()
  await page.keyboard.press('ArrowDown')
  if (page.url() === before) await page.keyboard.press('ArrowUp')
  await page.waitForTimeout(500)
  check('clavier : tournoi changé par les flèches', page.url() !== before)
  const toggle = page.locator('button[aria-pressed]', { hasText: /plein écran/i })
  check('clavier : bouton plein écran atteint', (await tabTo(page, toggle)) > 0)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
  check('clavier : plein écran, focus gardé', (await toggle.getAttribute('aria-pressed')) === 'true' && (await toggle.evaluate((el) => el === document.activeElement)))
  const follow = page.getByRole('button', { name: /dans le tableau/ }).first()
  check('clavier : « Voir dans le tableau » atteint', (await tabTo(page, follow)) > 0)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
  check('clavier : focus sur le match', await page.evaluate(() => Boolean(document.activeElement?.closest('[data-match-id]'))))
  await shot(page, 'clavier-plein-ecran')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  // Sans interface, Chromium laisse Échap natif au navigateur : le bouton sort aussi.
  if ((await toggle.getAttribute('aria-pressed')) === 'true') {
    await toggle.focus()
    await page.keyboard.press('Enter')
    await page.waitForTimeout(500)
  }
  check('clavier : sortie du plein écran', (await toggle.getAttribute('aria-pressed')) === 'false')
}

async function projection(page) {
  let target
  for (let i = 0; !target && i < 600; i++) {
    target = (await api('/tournaments?limit=100')).find((t) => t.name === `Charge ${loadTag}`)
    if (!target) await sleep(200)
  }
  if (!target) throw new Error(`aucun tournoi « Charge ${loadTag} » (touche « c » du lanceur)`)
  await openLive(page, target.id)
  console.log(`Écran projeté : ${page.url()}`)
  // Fin du match lue sur le serveur, affichage lu dans la page : même horloge, pas de 50 ms.
  let finished = 0
  let expected = []
  const deadline = performance.now() + 180_000
  while (performance.now() < deadline) {
    if (!finished) {
      const dashboard = await api(`/tournaments/${target.id}/dashboard?limit=1`)
      if (dashboard.matches.finished.length > 0) finished = performance.now()
    } else {
      if (!expected.some((row) => !row.endsWith(' 0'))) expected = await served(target.id)
      const shown = await shownRanking(page)
      if (expected.some((row) => !row.endsWith(' 0')) && shown.join() === expected.join()) {
        check('classement projeté = serveur, sans recharger la page', true, shown[0])
        console.log(`Fin du match vue → classement affiché : ${Math.round(performance.now() - finished)} ms`)
        const settled = await served(target.id)
        check('classement stable ensuite', settled.join() === (await shownRanking(page)).join())
        await shot(page, 'projection-charge')
        return
      }
    }
    await sleep(50)
  }
  check('classement projeté = serveur', false, 'délai de 180 s dépassé')
  await shot(page, 'projection-charge')
}

token = (await api('/login', { email: `${TAG}.organizer@example.test`, password: PASSWORD })).access_token
const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  const page = await (await browser.newContext({ locale: 'fr-FR', viewport: { width: 1600, height: 1000 } })).newPage()
  await signIn(page, `${TAG}.organizer@example.test`)
  await (mode === 'projection' ? projection(page) : walkthrough(page))
} finally {
  await browser.close()
}
if (failures.length > 0) {
  console.error(`${failures.length} contrôle(s) en échec`)
  process.exitCode = 1
}
