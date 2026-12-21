import { TournamentCover } from './TournamentCover'
import { Calendar03Icon, GameController03Icon, UserGroupIcon, UserIcon } from '@hugeicons/core-free-icons'
import { Link } from 'react-router'

import { SourceBadge } from '@/components/external/SourceBadge'
import { Icon } from '@/components/ui/icon'
import { formatDateRange, formatDay, teamFormatMessage } from '@/features/tournaments/format'
import { participantTypeLabelKey } from '@/features/tournaments/labels'
import { registrationWindow } from '@/features/tournaments/lifecycle'
import type { PublicTournament, Tournament } from '@/features/tournaments/types'
import { useI18n } from '@/i18n/context'
import { TournamentStatusBadge } from './TournamentStatusBadge'

interface TournamentCardProps {
  // Tournoi du catalogue, ou tournoi public (pages sans connexion).
  tournament: Tournament | PublicTournament
  // Fiche ouverte par la carte ; la fiche authentifiée par défaut.
  href?: string
  // Source d'un tournoi importé (nom affiché).
  sourceName?: string
  // Nom du jeu déjà résolu (« … » pendant le chargement) et première image du jeu.
  gameName: string
  gameImage?: string
}

// Carte du catalogue : image du jeu en couverture, statut, nom (lien vers la fiche), jeu,
// dates, format et capacité.
export function TournamentCard({ tournament, gameName, gameImage, href, sourceName }: TournamentCardProps) {
  const { t, lang } = useI18n()
  const cover = tournament.picture_url
    ? href?.startsWith('/public/') ? `/public${tournament.picture_url}` : tournament.picture_url
    : undefined
  const team = tournament.participant_type === 'team'
  const format = teamFormatMessage(tournament.team_min_starters, tournament.team_max_starters)
  const open = registrationWindow(tournament) === 'open'

  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-2xl bg-card text-card-foreground shadow-sm ring-1 ring-foreground/10 transition focus-within:ring-2 focus-within:ring-ring hover:-translate-y-0.5 hover:shadow-md hover:ring-primary/40 motion-reduce:transition-none motion-reduce:hover:translate-y-0">
      <div className="relative">
        <TournamentCover source={cover} name={tournament.name} provider={sourceName} gameName={gameName} gameImage={gameImage} />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/25 via-black/0 to-black/0" aria-hidden="true" />
        <TournamentStatusBadge status={tournament.status} className="absolute top-3 left-3 shadow-sm dark:bg-card" />
        {sourceName ? <SourceBadge name={sourceName} className="absolute top-3 right-3 shadow-sm dark:bg-card" /> : null}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="grid gap-1">
          <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-primary uppercase dark:text-violet-300">
            <Icon icon={GameController03Icon} size={14} />
            <span className="sr-only">{t('tournaments.game')}{t('common.colon')}</span>
            <span className="truncate">{gameName}</span>
          </p>
          <h2 className="text-lg leading-snug font-semibold break-words">
            <Link to={href ?? `/tournaments/${tournament.id}`} className="outline-none after:absolute after:inset-0 after:rounded-2xl">
              {tournament.name}
            </Link>
          </h2>
          {tournament.description && !sourceName ? (
            <p className="line-clamp-2 text-sm text-muted-foreground">{tournament.description}</p>
          ) : null}
        </div>

        {/* Importé : dates et capacité locales ne sont qu'un repli, seule la fiche montre celles de la source. */}
        {sourceName ? (
          <p className="mt-auto text-sm text-muted-foreground">{t('external.readOnly')}</p>
        ) : (
          <dl className="mt-auto grid gap-1.5 text-sm">
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">
                <Icon icon={Calendar03Icon} />
                <span className="sr-only">{t('tournaments.dates')}</span>
              </dt>
              <dd>{formatDateRange(lang, tournament.start_date, tournament.end_date)}</dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">
                <Icon icon={team ? UserGroupIcon : UserIcon} />
                <span className="sr-only">{t('tournaments.participantTypeLabel')}</span>
              </dt>
              <dd>
                {team && format ? t(format.key, format.params) : t(participantTypeLabelKey(tournament.participant_type))}
                {' · '}
                {t(team ? 'tournaments.capacityTeams' : 'tournaments.capacityPlayers', { count: tournament.max_participants })}
              </dd>
            </div>
          </dl>
        )}

        {open && tournament.registration_close_at ? (
          <p className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200">
            {t('tournaments.registrationUntil', { date: formatDay(lang, tournament.registration_close_at) })}
          </p>
        ) : null}
      </div>
    </article>
  )
}
