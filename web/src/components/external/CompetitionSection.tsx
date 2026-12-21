import { ArrowLeft01Icon, ArrowRight01Icon, InformationCircleIcon, RankingIcon, SwordIcon, UserMultipleIcon, Route01Icon, ChampionIcon } from '@hugeicons/core-free-icons'
import { useMemo, useState, type ReactNode } from 'react'

import { Avatar, Chip, EmptyState, SectionCard } from '@/components/common/page-blocks'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { missingCapabilities } from '@/features/external/format'
import { capabilityLabelKey, competitionStateLabelKey, externalFormatLabelKey, matchStateLabelKey } from '@/features/external/labels'
import {
  EXTERNAL_MATCH_STATES,
  type Capabilities,
  type ExternalEvent,
  type ExternalMatch,
  type ExternalMatchState,
  type TournamentSource,
} from '@/features/external/types'
import { useI18n } from '@/i18n/context'
import { cn } from '@/lib/utils'
import { SourceLink } from './SourceBadge'

const PAGE_SIZE = 24

const VIEWS = [
  ['phases', Route01Icon],
  ['participants', UserMultipleIcon],
  ['standings', RankingIcon],
  ['matches', SwordIcon],
] as const
type View = (typeof VIEWS)[number][0]

const normalize = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

// Compétition d'un tournoi importé, telle que la source l'a fournie (instantané du serveur) : phases,
// inscrits et têtes de série, classement, matchs et parties. Une donnée absente est signalée, jamais
// déduite ; les identifiants d'une épreuve ne valent que dans cette épreuve.
export function CompetitionSection({ source }: { source: TournamentSource }) {
  const { t } = useI18n()
  const [eventId, setEventId] = useState('')
  const [view, setView] = useState<View>('phases')
  const events = source.snapshot?.events ?? []
  const event = events.find((candidate) => candidate.external_id === eventId) ?? events[0]
  const missing = missingCapabilities(source.capabilities)

  return (
    <SectionCard
      id="competition-title"
      icon={ChampionIcon}
      title={t('external.competition.title')}
      subtitle={event ? [event.name, event.game].filter(Boolean).join(' · ') : undefined}
    >
      {!event ? (
        <EmptyState icon={ChampionIcon}>{t('external.notSupplied')}</EmptyState>
      ) : (
        <>
          <SourceLink url={event.url} label={t('external.import.original')} className="w-fit text-sm" />
          {missing.length > 0 ? (
            <p className="flex items-start gap-2 rounded-xl bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
              <Icon icon={InformationCircleIcon} size={18} className="mt-0.5 shrink-0" />
              {t('external.competition.missing', { fields: missing.map((item) => t(capabilityLabelKey(item))).join(', ') })}
            </p>
          ) : null}
          <div className="flex flex-wrap items-end justify-between gap-3">
            {events.length > 1 ? (
              <div className="grid min-w-0 gap-1">
                <Label htmlFor="competition-event">{t('external.competition.event')}</Label>
                <NativeSelect
                  id="competition-event"
                  value={event.external_id}
                  className="max-w-full"
                  onChange={(change) => setEventId(change.target.value)}
                >
                  {events.map((item) => (
                    <option key={item.external_id} value={item.external_id}>
                      {item.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : null}
            <div role="group" aria-label={t('external.competition.views')} className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
              {VIEWS.map(([value, icon]) => (
                <Button
                  key={value}
                  variant="ghost"
                  size="sm"
                  aria-pressed={view === value}
                  className={cn(view === value && 'bg-background shadow-sm')}
                  onClick={() => setView(value)}
                >
                  <Icon icon={icon} />
                  {t(`external.competition.${value}`)}
                </Button>
              ))}
            </div>
          </div>
          <EventView key={`${event.external_id}:${view}`} view={view} event={event} capabilities={source.capabilities} />
        </>
      )}
    </SectionCard>
  )
}

function EventView({ view, event, capabilities }: { view: View; event: ExternalEvent; capabilities: Capabilities }) {
  if (view === 'phases') return <Phases event={event} />
  if (view === 'participants') return <Participants event={event} />
  if (view === 'standings') return <Standings event={event} />
  return <Matches event={event} capabilities={capabilities} />
}

function NotSupplied() {
  const { t } = useI18n()
  return <EmptyState icon={InformationCircleIcon}>{t('external.notSupplied')}</EmptyState>
}

function useNames(event: ExternalEvent) {
  const { t } = useI18n()
  const names = useMemo(() => new Map(event.entrants.map((entrant) => [entrant.external_id, entrant.name])), [event])
  return (id: string | null) => (id === null ? t('matches.toBeDetermined') : (names.get(id) ?? t('external.notProvided')))
}

// Pages côté client : un instantané peut compter des milliers d'inscrits ou de matchs.
function Paged<T>({ items, label, children }: { items: readonly T[]; label: string; children: (visible: readonly T[]) => ReactNode }) {
  const { t } = useI18n()
  const [requested, setPage] = useState(1)
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const page = Math.min(requested, pages)
  return (
    <>
      {children(items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE))}
      {pages > 1 ? (
        <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <Icon icon={ArrowLeft01Icon} />
            {t('games.previous')}
          </Button>
          <span role="status" className="text-sm text-muted-foreground">
            {t('external.competition.page', { page, pages })}
          </span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t('games.next')}
            <Icon icon={ArrowRight01Icon} />
          </Button>
        </nav>
      ) : null}
    </>
  )
}

function NameFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useI18n()
  return (
    <div className="grid gap-1">
      <Label htmlFor="competition-filter">{t('external.competition.filter')}</Label>
      <Input id="competition-filter" type="search" value={value} maxLength={100} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}

function Phases({ event }: { event: ExternalEvent }) {
  const { t } = useI18n()
  if (event.phases.length === 0) return <NotSupplied />
  const phases = [...event.phases].sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
  return (
    <ol aria-label={t('external.competition.phases')} className="grid gap-3 md:grid-cols-2">
      {phases.map((phase) => (
        <li key={phase.external_id} className="grid content-start gap-2 rounded-xl bg-background/60 p-4 ring-1 ring-foreground/10 dark:bg-input/20">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold break-words">{phase.name}</h3>
            <Chip>{t(competitionStateLabelKey(phase.state))}</Chip>
          </div>
          <p className="text-sm text-muted-foreground">
            {t('external.competition.format')}{t('common.colon')}{' '}
            {phase.format ? t(externalFormatLabelKey(phase.format)) : t('external.notProvided')}
          </p>
          {phase.groups.length > 0 ? (
            <ul aria-label={t('external.competition.groupsOf', { name: phase.name })} className="flex flex-wrap gap-2 text-sm">
              {phase.groups.map((group) => (
                <li key={group.external_id}>
                  <Chip>{group.label ? t('external.competition.group', { label: group.label }) : t('external.competition.groupUnnamed')}</Chip>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ol>
  )
}

function Participants({ event }: { event: ExternalEvent }) {
  const { t } = useI18n()
  const [filter, setFilter] = useState('')
  const entrants = useMemo(
    () => [...event.entrants].sort((a, b) => (a.seed ?? Number.MAX_SAFE_INTEGER) - (b.seed ?? Number.MAX_SAFE_INTEGER)),
    [event],
  )
  if (entrants.length === 0) return <NotSupplied />
  const query = normalize(filter.trim())
  const shown = query ? entrants.filter((entrant) => normalize(entrant.name).includes(query)) : entrants
  return (
    <>
      <NameFilter value={filter} onChange={setFilter} />
      <p role="status" className="text-sm text-muted-foreground">{t('external.entrants', { count: shown.length })}</p>
      <Paged items={shown} label={t('external.competition.pagination')}>
        {(visible) => (
          <ul aria-label={t('external.competition.participants')} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((entrant) => (
              <li key={entrant.external_id} className="flex min-w-0 items-center gap-3 rounded-xl p-3 ring-1 ring-foreground/10">
                <Avatar name={entrant.name} className="size-8" />
                <span className="grid min-w-0">
                  <span className="truncate font-medium">{entrant.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {entrant.seed === null ? t('external.competition.noSeed') : t('external.competition.seed', { seed: entrant.seed })}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Paged>
    </>
  )
}

function Standings({ event }: { event: ExternalEvent }) {
  const { t } = useI18n()
  const nameOf = useNames(event)
  const rows = useMemo(() => [...event.standings].sort((a, b) => a.placement - b.placement), [event])
  if (rows.length === 0) return <NotSupplied />
  return (
    <Paged items={rows} label={t('external.competition.pagination')}>
      {(visible) => (
        <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t('external.competition.standings')}</caption>
            <thead>
              <tr className="border-b bg-muted/60">
                <th scope="col" className="w-20 px-3 py-2 font-medium">{t('matches.rankLabel')}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t('matches.participant')}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.entrant_id} className="border-b last:border-0">
                  <td className="px-3 py-2 font-mono font-bold">{row.placement}</td>
                  <th scope="row" className="px-3 py-2 font-medium">{nameOf(row.entrant_id)}</th>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Paged>
  )
}

function Matches({ event, capabilities }: { event: ExternalEvent; capabilities: Capabilities }) {
  const { t } = useI18n()
  const nameOf = useNames(event)
  const [filter, setFilter] = useState('')
  const [phaseId, setPhaseId] = useState('')
  const [state, setState] = useState<ExternalMatchState | ''>('')
  if (event.matches.length === 0) return <NotSupplied />
  const query = normalize(filter.trim())
  const shown = event.matches.filter(
    (match) =>
      (!phaseId || match.phase_id === phaseId) &&
      (!state || match.state === state) &&
      (!query || match.slots.some((slot) => slot.entrant_id !== null && normalize(nameOf(slot.entrant_id)).includes(query))),
  )
  return (
    <>
      <fieldset className="flex flex-wrap items-end gap-3 rounded-xl bg-muted/40 p-3">
        <legend className="sr-only">{t('matches.filters')}</legend>
        <NameFilter value={filter} onChange={setFilter} />
        {event.phases.length > 1 ? (
          <div className="grid min-w-0 gap-1">
            <Label htmlFor="competition-phase">{t('external.competition.phase')}</Label>
            <NativeSelect id="competition-phase" className="max-w-full" value={phaseId} onChange={(change) => setPhaseId(change.target.value)}>
              <option value="">{t('external.competition.allPhases')}</option>
              {event.phases.map((phase) => (
                <option key={phase.external_id} value={phase.external_id}>
                  {phase.name}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : null}
        <div className="grid gap-1">
          <Label htmlFor="competition-state">{t('matches.statusLabel')}</Label>
          <NativeSelect id="competition-state" value={state} onChange={(change) => setState(change.target.value as ExternalMatchState | '')}>
            <option value="">{t('matches.allStatuses')}</option>
            {EXTERNAL_MATCH_STATES.map((value) => (
              <option key={value} value={value}>
                {t(matchStateLabelKey(value))}
              </option>
            ))}
          </NativeSelect>
        </div>
      </fieldset>
      <p role="status" className="text-sm text-muted-foreground">{t('matches.count', { count: shown.length })}</p>
      {shown.length === 0 ? <EmptyState icon={SwordIcon}>{t('matches.emptyFiltered')}</EmptyState> : null}
      <Paged items={shown} label={t('external.competition.pagination')}>
        {(visible) => (
          <ul aria-label={t('external.competition.matches')} className="grid items-start gap-3 md:grid-cols-2">
            {visible.map((match) => (
              <li key={match.external_id}>
                <SourceMatch match={match} event={event} nameOf={nameOf} capabilities={capabilities} />
              </li>
            ))}
          </ul>
        )}
      </Paged>
    </>
  )
}

function SourceMatch({
  match,
  event,
  nameOf,
  capabilities,
}: {
  match: ExternalMatch
  event: ExternalEvent
  nameOf: (id: string | null) => string
  capabilities: Capabilities
}) {
  const { t } = useI18n()
  const phase = event.phases.find((candidate) => candidate.external_id === match.phase_id)
  const group = phase?.groups.find((candidate) => candidate.external_id === match.group_id)
  const place = [phase?.name, group?.label ? t('external.competition.group', { label: group.label }) : null].filter(Boolean).join(' · ')
  return (
    <article className="grid gap-2 rounded-xl bg-background/60 p-4 text-sm ring-1 ring-foreground/10 dark:bg-input/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {match.round_label ?? (match.round !== null ? t('matches.roundNumber', { round: Math.abs(match.round) }) : t('external.competition.match'))}
        </h3>
        <Chip>{t(matchStateLabelKey(match.state))}</Chip>
      </div>
      {place ? <p className="text-xs text-muted-foreground">{place}</p> : null}
      <ul className="grid gap-1">
        {match.slots.map((slot, index) => {
          const won = slot.entrant_id !== null && slot.entrant_id === match.winner_entrant_id
          return (
            <li key={index} className={cn('flex items-center justify-between gap-2', won && 'font-semibold')}>
              <span className={cn('min-w-0 truncate', slot.entrant_id === null && 'text-muted-foreground italic')}>{nameOf(slot.entrant_id)}</span>
              <span className="flex shrink-0 items-center gap-2">
                {won ? <Chip>{t('external.competition.winner')}</Chip> : null}
                <span className="font-mono tabular-nums">
                  {slot.score ?? <><span aria-hidden="true">–</span><span className="sr-only">{t('external.competition.noScore')}</span></>}
                </span>
              </span>
            </li>
          )
        })}
      </ul>
      {match.forfeit ? <p className="text-muted-foreground">{t('external.competition.forfeit')}</p> : null}
      {match.games.length > 0 ? (
        <details>
          <summary className="cursor-pointer font-medium">{t('external.competition.games', { count: match.games.length })}</summary>
          <ol className="mt-2 grid gap-2">
            {match.games.map((game, index) => (
              <li key={game.external_id ?? `${game.order}-${index}`} className="grid gap-1 border-t pt-2">
                <span className="font-medium">{t('external.competition.gameNumber', { number: game.order })}</span>
                {game.winner_entrant_id ? (
                  <span>{t('matches.games.wonBy', { name: nameOf(game.winner_entrant_id) })}</span>
                ) : null}
                {capabilities.stages ? (
                  <span>
                    {t('external.competition.stage')}{t('common.colon')} {game.stage ?? t('external.notProvided')}
                  </span>
                ) : null}
                {capabilities.characters && game.selections.length > 0 ? (
                  <ul aria-label={t('external.capabilities.characters')} className="grid gap-0.5 text-muted-foreground">
                    {game.selections.map((selection, position) => (
                      <li key={`${selection.entrant_id}-${position}`}>
                        {nameOf(selection.entrant_id)}{t('common.colon')} {selection.character ?? t('external.notProvided')}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ol>
        </details>
      ) : capabilities.games && match.state === 'completed' ? (
        <p className="text-xs text-muted-foreground">{t('external.competition.noGames')}</p>
      ) : null}
      <SourceLink url={match.url} label={t('external.competition.original')} className="text-xs" />
    </article>
  )
}
