import {
  FullScreenIcon,
  HierarchyIcon,
  LiveStreaming01Icon,
  MinimizeScreenIcon,
  RefreshIcon,
  Tv01Icon,
  WifiDisconnected01Icon,
} from '@hugeicons/core-free-icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'

import { EmptyState, PageHero, SectionCard } from '@/components/common/page-blocks'
import { AudienceQuestions } from '@/components/dashboard/AudienceQuestions'
import { AudienceRankings } from '@/components/dashboard/AudienceRankings'
import { AudienceSplits } from '@/components/dashboard/AudienceSplits'
import { LiveCompetition, type CompetitionView } from '@/components/dashboard/LiveCompetition'
import { LiveMatchFeed, type FeedContext } from '@/components/dashboard/LiveMatchFeed'
import { StateMessage } from '@/components/games/StateMessage'
import type { MatchDisplay } from '@/components/matches/MatchCard'
import { FilterSelect, type FilterOption } from '@/components/spectators/FilterSelect'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { DASHBOARD_EVENTS, getDashboard } from '@/features/dashboard/api'
import { audienceKey, rankingRows } from '@/features/dashboard/audience'
import { LiveDashboardContext, type LiveDashboardValue, type RankingScope } from '@/features/dashboard/context'
import type { DashboardSnapshot, DashboardStep } from '@/features/dashboard/types'
import { groupIndexes, matchesPath, matchNumbers } from '@/features/matches/organize'
import type { Match } from '@/features/matches/types'
import { isElimination } from '@/features/matches/validation'
import { listAllTournaments } from '@/features/spectators/api'
import { isUuid } from '@/features/teams/validation'
import { getTournament } from '@/features/tournaments/api'
import { tournamentErrorKey } from '@/features/tournaments/errors'
import type { Tournament, TournamentStatus } from '@/features/tournaments/types'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useDashboardAnnouncement } from '@/hooks/use-dashboard-announcement'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useFullscreen } from '@/hooks/use-fullscreen'
import { useLiveUpdates } from '@/hooks/use-live-updates'
import { useParticipantIdentities } from '@/hooks/use-participant-identities'
import { useI18n } from '@/i18n/context'
import { ApiError } from '@/lib/api/http'
import { cn } from '@/lib/utils'

// Ordre de la liste des tournois : ceux qui se jouent d'abord.
const STATUS_ORDER: Record<TournamentStatus, number> = { ongoing: 0, registration: 1, finished: 2, draft: 3, cancelled: 4 }

const byStatus = (tournaments: readonly Tournament[]) =>
  [...tournaments].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name))

// Étape montrée par défaut : celle d'un match en cours, sinon l'étape en cours, sinon la dernière
// commencée, sinon la première.
function defaultStep(snapshot: DashboardSnapshot): DashboardStep | null {
  const live = snapshot.matches.current[0]?.step_id
  return (
    snapshot.steps.find((step) => step.id === live) ??
    snapshot.steps.find((step) => step.status === 'ongoing') ??
    [...snapshot.steps].reverse().find((step) => step.status !== 'pending') ??
    snapshot.steps[0] ??
    null
  )
}

// Empreinte des résultats : change quand un match commence, se termine ou est corrigé.
const resultsKey = (snapshot: DashboardSnapshot) =>
  snapshot.steps
    .flatMap((step) => step.matches)
    .map((match) => `${match.id}:${match.status}:${match.participants.map((p) => `${p.participant_id}=${p.points}/${p.rank}/${p.result}/${p.games_won}`).join(',')}`)
    .join(';')

interface Loaded {
  snapshot: DashboardSnapshot
  // Groupe dont l'instantané contient le classement.
  groupId: string | null
  groupDenied: boolean
}

// Tableau de bord en direct d'un tournoi (/live?tournament=…), à projeter en plein écran pendant
// une LAN : fil des matchs (en cours, à venir, derniers résultats), compétition (tableau ou
// classement, liste par ronde) et audience (classements des spectateurs, répartition des pronostics,
// réussite au Pick'em). Un seul instantané (GET /tournaments/{id}/dashboard) alimente tous
// les panneaux, ceux de l'audience via LiveDashboardContext ; il se relit à chaque
// événement du tournoi et après une reconnexion, sans recharger la page.
export default function LiveDashboardPage() {
  const { t, lang } = useI18n()
  const [params, setParams] = useSearchParams()
  const root = useRef<HTMLDivElement>(null)
  const competition = useRef<HTMLDivElement>(null)
  const toggleButton = useRef<HTMLButtonElement>(null)
  const fullscreen = useFullscreen(root)
  const projection = fullscreen.active

  const tournaments = useAsyncResource((signal) => listAllTournaments(signal), [])
  const list = useMemo(() => (tournaments.state.status === 'success' ? byStatus(tournaments.state.data) : []), [tournaments.state])
  const requested = params.get('tournament')
  const tournamentId = requested && isUuid(requested) ? requested : (list[0]?.id ?? '')
  const rawGroup = params.get('group')
  const groupId = rawGroup && isUuid(rawGroup) ? rawGroup : null

  const ranking: RankingScope = groupId ? 'group' : params.get('ranking') === 'overall' ? 'overall' : 'tournament'

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value)
          else next.delete(key)
        }
        return next
      },
      { replace: true },
    )

  // Un groupe refusé (non-membre, groupe supprimé) ne bloque pas l'écran : son classement est retiré.
  const { state, reload, refresh } = useAsyncResource<Loaded | null>(async (signal) => {
    if (!tournamentId) return null
    try {
      return { snapshot: await getDashboard(tournamentId, { groupId: groupId ?? undefined }, signal), groupId, groupDenied: false }
    } catch (error) {
      if (!groupId || !(error instanceof ApiError) || error.status !== 404) throw error
      return { snapshot: await getDashboard(tournamentId, {}, signal), groupId: null, groupDenied: true }
    }
  }, [tournamentId, groupId])
  // Changer de classement ou actualiser garde l'écran affiché pendant la relecture.
  const [kept, setKept] = useState<Loaded | null>(null)
  const fresh = state.status === 'success' ? state.data : null
  if (fresh && fresh !== kept) setKept(fresh)
  const loaded = fresh ?? (state.status === 'loading' && kept?.snapshot.tournament.id === tournamentId ? kept : null)
  const snapshot = loaded?.snapshot ?? null
  const groupDenied = loaded?.groupDenied ?? false
  const groupPending = loaded !== null && loaded.groupId !== groupId
  const [groupUnavailable, setGroupUnavailable] = useState(false)
  useEffect(() => {
    if (!groupDenied) return
    setGroupUnavailable(true)
    update({ group: null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupDenied])

  // Type d'inscrits (joueurs ou équipes) pour nommer les participants.
  const tournament = useAsyncResource((signal) => (tournamentId ? getTournament(tournamentId, signal) : Promise.resolve(null)), [tournamentId])
  const details = tournament.state.status === 'success' ? tournament.state.data : null
  const people = useParticipantIdentities(details ?? { id: tournamentId, participant_type: 'solo' }, details !== null)

  const topic = tournamentId ? `tournament:${tournamentId}` : null
  // Pronostic d'un spectateur sur un match : rien de visible ici avant le verrouillage (sans match).
  const live = useLiveUpdates(topic, DASHBOARD_EVENTS, refresh, (event) => event.event !== 'predictions.updated' || event.data.match_id === undefined)
  useLiveUpdates(topic, ['tournament.updated'], people.refresh)

  const message = useDashboardAnnouncement(
    snapshot ? { scope: snapshot.tournament.id, key: resultsKey(snapshot) } : null,
    snapshot && !groupPending
      ? { scope: `${snapshot.tournament.id} ${ranking} ${groupId ?? ''}`, key: audienceKey(snapshot, rankingRows(snapshot, ranking) ?? []) }
      : null,
  )

  // Étape affichée (dans l'URL, stable pendant les relectures) et vue de la compétition.
  const steps = useMemo(() => snapshot?.steps ?? [], [snapshot])
  const step = steps.find((candidate) => candidate.id === params.get('step')) ?? (snapshot ? defaultStep(snapshot) : null)
  const [view, setView] = useState<CompetitionView>('visual')
  const [highlight, setHighlight] = useState<string | null>(null)
  const pendingFocus = useRef<string | null>(null)

  const numbers = useMemo(() => {
    const all = new Map<string, number>()
    for (const candidate of steps) for (const [id, number] of matchNumbers(candidate.matches)) all.set(id, number)
    return all
  }, [steps])
  const feedContext: FeedContext = {
    steps: new Map(steps.map((candidate) => [candidate.id, candidate])),
    numbers,
    identity: people.identity,
  }
  const display: MatchDisplay = {
    numbers,
    identity: people.identity,
    groupIndexes: groupIndexes(step?.groups ?? []),
    matchPath: (match) => `${matchesPath(tournamentId, match.step_id)}/${match.id}`,
    highlightId: highlight,
  }

  // Suivre un résultat dans le tableau : son étape, une vue qui le montre, puis le focus sur lui.
  function follow(match: Match) {
    const target = steps.find((candidate) => candidate.id === match.step_id)
    if (!target) return
    update({ step: target.id })
    if (!isElimination(target)) setView('list')
    setHighlight(match.id)
    pendingFocus.current = match.id
  }
  useEffect(() => {
    const id = pendingFocus.current
    if (!id) return
    const found = competition.current?.querySelector<HTMLElement>(`[data-match-id="${id}"]`)
    if (!found) return
    pendingFocus.current = null
    const focusable = found.matches('a') ? found : found.querySelector<HTMLElement>('a')
    focusable?.scrollIntoView?.({ block: 'center', inline: 'center' })
    focusable?.focus()
  })

  // Le bouton de plein écran garde le focus en entrant et en sortant.
  const toggled = useRef(false)
  useEffect(() => {
    if (!toggled.current) return
    toggled.current = false
    toggleButton.current?.focus()
  }, [projection])

  const name = snapshot?.tournament.name ?? details?.name
  const title = t('liveDashboard.title')
  useDocumentTitle(name ? `${title} · ${name}` : title)

  const options: FilterOption[] = list.map((candidate) => ({ value: candidate.id, label: candidate.name }))
  if (tournamentId && !list.some((candidate) => candidate.id === tournamentId) && name) options.unshift({ value: tournamentId, label: name })
  const ongoing = list.filter((candidate) => candidate.status === 'ongoing')
  const others = list.filter((candidate) => candidate.status !== 'ongoing')
  const choices =
    ongoing.length > 0 && others.length > 0
      ? [
          ...options.filter((option) => !list.some((candidate) => candidate.id === option.value)),
          { label: t('liveDashboard.ongoingTournaments'), options: ongoing.map((candidate) => ({ value: candidate.id, label: candidate.name })) },
          { label: t('liveDashboard.otherTournaments'), options: others.map((candidate) => ({ value: candidate.id, label: candidate.name })) },
        ]
      : options

  function selectRanking(changes: { ranking: string | null; group: string | null }) {
    setGroupUnavailable(false)
    update(changes)
  }

  const context: LiveDashboardValue | null = snapshot
    ? {
        tournamentId: snapshot.tournament.id,
        snapshot,
        ranking,
        groupId,
        groupPending,
        groupUnavailable,
        selectTournamentRanking: () => selectRanking({ ranking: null, group: null }),
        selectOverallRanking: () => selectRanking({ ranking: 'overall', group: null }),
        selectGroupRanking: (id) => selectRanking({ ranking: null, group: id }),
        projection,
      }
    : null

  return (
    <div
      ref={root}
      className={cn(
        projection
          ? 'fixed inset-0 z-50 grid content-start gap-6 overflow-y-auto bg-background p-4 text-base sm:p-8 lg:text-lg'
          : 'grid w-full max-w-[110rem] gap-6 self-start',
      )}
    >
      {projection ? null : <PageHero icon={Tv01Icon} title={title} description={t('liveDashboard.description')} />}

      <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl bg-card p-4 shadow-sm ring-1 ring-foreground/10">
        <div className="flex min-w-0 flex-wrap items-end gap-4">
          {projection && name ? (
            <h1 className="text-3xl font-bold tracking-tight break-words lg:text-4xl">{name}</h1>
          ) : null}
          <FilterSelect
            label={t('liveDashboard.tournament')}
            value={tournamentId}
            options={choices}
            disabled={tournaments.state.status === 'loading' && choices.length === 0}
            onChange={(value) => {
              setHighlight(null)
              setGroupUnavailable(false)
              update({ tournament: value, step: null })
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {snapshot ? (
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold ring-1 ring-inset',
                live
                  ? 'bg-emerald-50 text-emerald-800 ring-emerald-600/30 dark:bg-emerald-500/15 dark:text-emerald-200'
                  : 'bg-amber-50 text-amber-900 ring-amber-600/30 dark:bg-amber-500/15 dark:text-amber-100',
              )}
            >
              <Icon icon={live ? LiveStreaming01Icon : WifiDisconnected01Icon} size={16} />
              {t(live ? 'liveDashboard.connected' : 'liveDashboard.reconnecting')}
            </span>
          ) : null}
          {snapshot ? (
            <span className="text-sm text-muted-foreground">
              {t('liveDashboard.updatedAt', { time: new Date(snapshot.generated_at).toLocaleTimeString(lang) })}
            </span>
          ) : null}
          <Button
            variant="outline"
            disabled={!tournamentId}
            onClick={() => {
              reload()
              people.reload()
            }}
          >
            <Icon icon={RefreshIcon} />
            {t('liveDashboard.refresh')}
          </Button>
          <Button
            ref={toggleButton}
            aria-pressed={projection}
            onClick={() => {
              toggled.current = true
              fullscreen.toggle()
            }}
          >
            <Icon icon={projection ? MinimizeScreenIcon : FullScreenIcon} />
            {t(projection ? 'liveDashboard.exitFullscreen' : 'liveDashboard.enterFullscreen')}
          </Button>
        </div>
        {projection ? <p className="w-full text-sm text-muted-foreground">{t('liveDashboard.fullscreenHint')}</p> : null}
      </div>

      <p role="status" className="sr-only">
        {message}
      </p>

      {tournaments.state.status === 'error' ? (
        <StateMessage
          kind="error"
          action={
            <Button variant="outline" size="sm" onClick={tournaments.reload}>
              {t('common.retry')}
            </Button>
          }
        >
          {t('liveDashboard.errors.tournaments')}
        </StateMessage>
      ) : null}
      {!tournamentId && tournaments.state.status === 'loading' ? <StateMessage kind="loading">{t('liveDashboard.loadingTournaments')}</StateMessage> : null}
      {!tournamentId && tournaments.state.status === 'success' ? <EmptyState icon={Tv01Icon}>{t('liveDashboard.noTournaments')}</EmptyState> : null}
      {requested && !isUuid(requested) ? <StateMessage kind="error">{t('tournaments.errors.invalidId')}</StateMessage> : null}
      {tournamentId && state.status === 'loading' && !snapshot ? <StateMessage kind="loading">{t('liveDashboard.loading')}</StateMessage> : null}
      {state.status === 'error' ? (
        <StateMessage
          kind="error"
          action={
            <Button variant="outline" size="sm" onClick={reload}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(tournamentErrorKey(state.error))}
        </StateMessage>
      ) : null}

      {snapshot && context ? (
        <LiveDashboardContext.Provider value={context}>
          <SectionCard id="live-feed-title" icon={LiveStreaming01Icon} title={t('liveDashboard.feed.title')} subtitle={t('liveDashboard.feed.hint')}>
            <LiveMatchFeed matches={snapshot.matches} context={feedContext} projection={projection} onFollow={follow} />
          </SectionCard>
          <div ref={competition}>
            <SectionCard id="live-competition-title" icon={HierarchyIcon} title={t('liveDashboard.competition.title')} subtitle={t('liveDashboard.competition.hint')}>
              <LiveCompetition
                steps={steps}
                step={step}
                onSelectStep={(id) => {
                  setHighlight(null)
                  update({ step: id })
                }}
                view={view}
                onView={setView}
                display={display}
                identity={people.identity}
                projection={projection}
              />
            </SectionCard>
          </div>
          <div className="grid grid-cols-1 items-start gap-6 2xl:grid-cols-2">
            <AudienceRankings />
            <AudienceSplits context={feedContext} />
          </div>
          <AudienceQuestions identity={people.identity} />
        </LiveDashboardContext.Provider>
      ) : null}
    </div>
  )
}
