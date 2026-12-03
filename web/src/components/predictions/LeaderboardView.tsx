import { ArrowLeft01Icon, ArrowRight01Icon, RankingIcon } from '@hugeicons/core-free-icons'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'

import { EmptyState, SectionCard } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { getLeaderboard } from '@/features/predictions/api'
import { predictionErrorKey } from '@/features/predictions/errors'
import { LEADERBOARD_EVENTS } from '@/features/predictions/events'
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

// Classement paginé (page dans l'URL) d'un tournoi, ou général sans identifiant, tenu à jour par
// le temps réel. Les changements sont annoncés une fois, après regroupement.
export function LeaderboardView({ tournamentId, title }: { tournamentId: string | null; title: string }) {
  const { t, lang } = useI18n()
  const { userId } = useAuth()
  const [params, setParams] = useSearchParams()
  const page = readPage(params.get('page'))
  const { state, reload, refresh } = useAsyncResource((signal) => getLeaderboard(tournamentId, { page }, signal), [tournamentId, page])
  const live = useLiveUpdates(tournamentId ? `tournament:${tournamentId}` : 'leaderboard', LEADERBOARD_EVENTS, refresh)
  const data = state.status === 'success' ? state.data : null
  // Dernière page reçue, gardée pendant le chargement de la suivante : la pagination (et le bouton
  // qui a le focus clavier) reste en place au lieu de disparaître du DOM.
  const [kept, setKept] = useState<{ tournamentId: string | null; data: NonNullable<typeof data> } | null>(null)
  if (data && (kept?.data !== data || kept.tournamentId !== tournamentId)) setKept({ tournamentId, data })
  const loading = state.status === 'loading'
  const shown = data ?? (loading && kept?.tournamentId === tournamentId ? kept.data : null)

  const { message, announce } = useAnnouncement()
  const seen = useRef<{ view: string; rows: string } | null>(null)
  useEffect(() => {
    if (!data) return
    const view = `${tournamentId} ${page}`
    const rows = JSON.stringify(data.rows)
    const previous = seen.current
    seen.current = { view, rows }
    // Un changement de page est déjà perçu par l'utilisateur : seul le temps réel s'annonce.
    if (!previous || previous.view !== view || previous.rows === rows) return
    const mine = data.rows.find((row) => row.user_id === userId)
    announce(
      mine
        ? t('predictions.leaderboard.updatedMine', { rank: mine.rank, points: formatPoints(lang, mine.points) })
        : t('predictions.leaderboard.updated'),
    )
  }, [data, tournamentId, page, userId, announce, t, lang])

  const goTo = (next: number) => setParams(next > 1 ? { page: String(next) } : {})

  return (
    <SectionCard
      id="leaderboard-title"
      icon={RankingIcon}
      title={title}
      subtitle={t(tournamentId ? 'predictions.leaderboard.description' : 'predictions.leaderboard.globalDescription')}
      actions={<LiveBadge live={live} />}
    >
      <p role="status" className="sr-only">
        {message}
      </p>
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
        <div aria-busy={loading} className={loading ? 'opacity-60' : undefined}>
          <LeaderboardTable rows={shown.rows} caption={title} />
        </div>
      ) : null}
      {shown && shown.rows.length > 0 && (loading || page > 1 || shown.hasNext) ? (
        <nav aria-label={t('predictions.leaderboard.pagination')} className="flex items-center justify-between gap-3">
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
