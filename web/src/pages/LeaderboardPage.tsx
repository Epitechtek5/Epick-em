import { RankingIcon } from '@hugeicons/core-free-icons'

import { PageHero } from '@/components/common/page-blocks'
import { LeaderboardView } from '@/components/predictions/LeaderboardView'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useI18n } from '@/i18n/context'

// Classement général des spectateurs (/leaderboard).
export default function LeaderboardPage() {
  const { t } = useI18n()
  useDocumentTitle(t('predictions.leaderboard.globalTitle'))
  return (
    <div className="grid w-full max-w-5xl gap-6 self-start">
      <PageHero icon={RankingIcon} title={t('predictions.leaderboard.globalTitle')} description={t('predictions.leaderboard.globalDescription')} />
      <LeaderboardView tournamentId={null} title={t('predictions.leaderboard.title')} />
    </div>
  )
}
