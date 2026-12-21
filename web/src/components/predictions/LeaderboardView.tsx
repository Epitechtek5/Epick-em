import { ArrowLeft01Icon, ArrowRight01Icon, RankingIcon, TransactionHistoryIcon } from '@hugeicons/core-free-icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'

import { EmptyState, SectionCard } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { predictionErrorKey } from '@/features/predictions/errors'
import { LEADERBOARD_EVENTS } from '@/features/predictions/events'
import { getScopedLeaderboard, leaderboardTopic } from '@/features/spectators/api'
import type { LeaderboardSource } from '@/features/spectators/types'
import { formatPoints } from '@/features/tournaments/format'
import { useAnnouncement } from '@/hooks/use-announcement'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useLiveUpdates } from '@/hooks/use-live-updates'
import { useI18n } from '@/i18n/context'
import { useAuth } from '@/lib/auth/auth-context'
import { LeaderboardTable } from './LeaderboardTable'
import { LiveBadge } from './PredictionBadges'

function readPage(raw: string | null): number {
  const page = Number.parseInt(raw ?? '1', 10)
  return Number.isFinite(page) && page >= 1 ? page : 1
}

const sourceKey = (source: LeaderboardSource) =>
  source.kind === 'global'
    ? 'global'
    : source.kind === 'group'
      ? `group:${source.id}:${source.tournamentId ?? ''}:${source.seasonId ?? ''}`
      : `${source.kind}:${source.id}`

// Classement paginé (page dans l'URL) : général, d'un tournoi, d'une saison ou d'un groupe privé,
// tenu à jour par le temps réel (résultat ou correction). Les changements sont annoncés une fois,
// après regroupement ; une variation de mes points renvoie vers l'historique qui l'explique. La
// relecture est silencieuse : le tableau reste en place et le focus clavier n'est pas perdu.
export function LeaderboardView({
  source,
  title,
  subtitle,
  filters,
}: {
  source: LeaderboardSource
  title: string
  subtitle?: ReactNode
  // Filtres posés au-dessus du tableau (saison, groupe…).
  filters?: ReactNode
}) {
  const { t, lang } = useI18n()
  const { userId } = useAuth()
  const [params, setParams] = useSearchParams()
  const page = readPage(params.get('page'))
  const key = sourceKey(source)
  const { state, reload, refresh } = useAsyncResource((signal) => getScopedLeaderboard(source, { page }, signal), [key, page])
  const live = useLiveUpdates(leaderboardTopic(source), LEADERBOARD_EVENTS, refresh)
  const data = state.status === 'success' ? state.data : null
  // Dernière page reçue, gardée pendant le chargement de la suivante : la pagination (et le bouton
  // qui a le focus clavier) reste en place au lieu de disparaître du DOM.
  const [kept, setKept] = useState<{ key: string; data: NonNullable<typeof data> } | null>(null)
  if (data && (kept?.data !== data || kept.key !== key)) setKept({ key, data })
  const loading = state.status === 'loading'
  const shown = data ?? (loading && kept?.key === key ? kept.data : null)

  const { message, announce } = useAnnouncement()
  const seen = useRef<{ view: string; rows: string; mine: number | null } | null>(null)
  // Variation de mes points constatée en direct sur ce classement.
  const [change, setChange] = useState<{ view: string; delta: number } | null>(null)
  useEffect(() => {
    if (!data) return
    const view = `${key} ${page}`
    const rows = JSON.stringify(data.rows)
    const mine = data.rows.find((row) => row.user_id === userId)
    const previous = seen.current
    seen.current = { view, rows, mine: mine?.points ?? null }
    // Un changement de page est déjà perçu par l'utilisateur : seul le temps réel s'annonce.
    if (!previous || previous.view !== view || previous.rows === rows) return
    if (mine && previous.mine !== null && previous.mine !== mine.points) setChange({ view, delta: mine.points - previous.mine })
    announce(
      mine
        ? t('predictions.leaderboard.updatedMine', { rank: mine.rank, points: formatPoints(lang, mine.points) })
        : t('predictions.leaderboard.updated'),
    )
  }, [data, key, page, userId, announce, t, lang])

  // Les autres paramètres de l'URL (portée, filtres) sont conservés.
  const goTo = (next: number) =>
    setParams((current) => {
      const updated = new URLSearchParams(current)
      if (next > 1) updated.set('page', String(next))
      else updated.delete('page')
      return updated
    })
  const tournamentId = source.kind === 'tournament' ? source.id : source.kind === 'group' ? source.tournamentId : undefined
  const delta = change?.view === `${key} ${page}` ? change.delta : 0

  return (
    <SectionCard
      id="leaderboard-title"
      icon={RankingIcon}
      title={title}
      subtitle={subtitle ?? t(source.kind === 'tournament' ? 'predictions.leaderboard.description' : 'predictions.leaderboard.globalDescription')}
      actions={<LiveBadge live={live} />}
    >
      <p role="status" className="sr-only">
        {message}
      </p>
      {filters}
      {delta !== 0 ? (
        <Link
          to={tournamentId ? `/rewards?tournament=${tournamentId}#score-history-title` : '/rewards#score-history-title'}
          className="flex flex-wrap items-center gap-2 rounded-xl bg-primary/10 px-4 py-3 text-sm font-semibold text-primary outline-none hover:bg-primary/15 focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-primary/25 dark:text-violet-100"
        >
          <Icon icon={TransactionHistoryIcon} size={18} />
          {t('spectators.pointsChanged', { delta: `${delta > 0 ? '+' : ''}${formatPoints(lang, delta)}` })}
          <span className="underline underline-offset-4">{t('spectators.explainChange')}</span>
        </Link>
      ) : null}
      {loading && !shown ? <StateMessage kind="loading">{t('predictions.leaderboard.loading')}</StateMessage> : null}
      {state.status === 'error' ? (
        <StateMessage
          kind="error"
          action={
            <Button variant="outline" size="sm" onClick={reload}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(predictionErrorKey(state.error))}
        </StateMessage>
      ) : null}
      {shown && shown.rows.length === 0 ? (
        <EmptyState icon={RankingIcon}>{t(page > 1 ? 'predictions.leaderboard.emptyPage' : 'predictions.leaderboard.empty')}</EmptyState>
      ) : null}
      {shown && shown.rows.length === 0 && page > 1 ? (
        <Button variant="outline" className="justify-self-center" onClick={() => goTo(1)}>
          {t('predictions.leaderboard.firstPage')}
        </Button>
      ) : null}
      {shown && shown.rows.length > 0 ? (
        <div aria-busy={loading} className="min-w-0 aria-busy:opacity-60">
          <LeaderboardTable rows={shown.rows} caption={title} />
        </div>
      ) : null}
      {shown && shown.rows.length > 0 && (loading || page > 1 || shown.hasNext) ? (
        <nav aria-label={t('predictions.leaderboard.pagination')} className="flex flex-wrap items-center justify-between gap-3">
          {/* aria-disabled plutôt que disabled : un bouton désactivé perd le focus clavier. */}
          <Button
            variant="outline"
            aria-disabled={page <= 1 || loading}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            onClick={() => {
              if (page > 1 && !loading) goTo(page - 1)
            }}
          >
            <Icon icon={ArrowLeft01Icon} />
            {t('games.previous')}
          </Button>
          <span className="text-sm text-muted-foreground" aria-current="page">
            {t('predictions.leaderboard.page', { page })}
          </span>
          <Button
            variant="outline"
            aria-disabled={!data?.hasNext}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            onClick={() => {
              if (data?.hasNext) goTo(page + 1)
            }}
          >
            {t('games.next')}
            <Icon icon={ArrowRight01Icon} />
          </Button>
        </nav>
      ) : null}
    </SectionCard>
  )
}
