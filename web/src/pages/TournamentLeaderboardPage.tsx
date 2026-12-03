import { ArrowLeft01Icon, RankingIcon } from '@hugeicons/core-free-icons'
import { Link, useParams } from 'react-router'

import { HERO_BACK, PageHero } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { LeaderboardView } from '@/components/predictions/LeaderboardView'
import { TournamentPredictionNav } from '@/components/predictions/TournamentPredictionNav'
import { Icon } from '@/components/ui/icon'
import { isUuid } from '@/features/teams/validation'
import { getTournament } from '@/features/tournaments/api'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useI18n } from '@/i18n/context'

// Classement des spectateurs d'un tournoi, local ou importé (/tournaments/:tournamentId/leaderboard).
export default function TournamentLeaderboardPage() {
  const { tournamentId = '' } = useParams()
  const { t } = useI18n()
  const valid = isUuid(tournamentId)
  // Le nom est un confort : sans lui, le classement reste lisible.
  const { state } = useAsyncResource((signal) => (valid ? getTournament(tournamentId, signal) : Promise.resolve(null)), [tournamentId])
  const name = state.status === 'success' ? state.data?.name : undefined
  const title = t('predictions.leaderboard.title')
  useDocumentTitle(name ? `${title} · ${name}` : title)

  return (
    <div className="grid w-full max-w-5xl gap-6 self-start">
      <PageHero
        icon={RankingIcon}
        title={title}
        description={name}
        back={
          <Link to={valid ? `/tournaments/${tournamentId}` : '/tournaments'} className={HERO_BACK}>
            <Icon icon={ArrowLeft01Icon} size={16} />
            {t(valid ? 'tournaments.returnToTournament' : 'tournaments.returnToCatalog')}
          </Link>
        }
      />
      {valid ? (
        <>
          <TournamentPredictionNav tournamentId={tournamentId} />
          <LeaderboardView key={tournamentId} tournamentId={tournamentId} title={t('predictions.leaderboard.nav')} />
        </>
      ) : (
        <StateMessage kind="error">{t('tournaments.errors.invalidId')}</StateMessage>
      )}
    </div>
  )
}
