import { FitToScreenIcon, ZoomInAreaIcon, ZoomOutAreaIcon } from '@hugeicons/core-free-icons'
import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'

import { BracketPrediction } from '@/components/predictions/MatchPredictionToggle'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { useTournamentSource } from '@/features/external/source-context'
import { sourceScore } from '@/features/external/format'
import { bracketLabelKey, matchStatusLabelKey, resultLabelKey } from '@/features/matches/labels'
import { feeders, isBye, isFinalReset, layoutBracket, openSlots, orderedParticipants } from '@/features/matches/organize'
import type { Match, MatchParticipant } from '@/features/matches/types'
import { matchCapacity } from '@/features/matches/validation'
import type { Step } from '@/features/steps/types'
import { formatPoints } from '@/features/tournaments/format'
import { useI18n } from '@/i18n/context'
import { cn } from '@/lib/utils'
import { MatchStatusBadge, ResultBadge } from './MatchBadges'
import { SlotLabel, type MatchDisplay } from './MatchCard'

export const ZOOM_MIN = 0.5
export const ZOOM_MAX = 1.5
const ZOOM_STEP = 0.1

const clampZoom = (value: number) => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value)) * 100) / 100

// Tableau d'élimination graphique : une colonne par tour, une bande par tableau (double
// élimination), liens tracés d'après `next_match_id`. Rien n'est déduit : un tableau incomplet
// (lien manquant, match vide) est montré tel quel. Défilement horizontal au clavier (zone
// focalisable) et zoom ; chaque match ouvre son détail. L'alternative textuelle est la liste par tour.
export function MatchBracket({ step, matches, display }: { step: Step; matches: readonly Match[]; display: MatchDisplay }) {
  const { t, lang } = useI18n()
  const { source } = useTournamentSource()
  const viewport = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const capacity = matchCapacity(step)
  const slots = Math.max(2, Math.min(capacity, Math.max(2, ...matches.map((match) => match.participants.length))))
  const layout = useMemo(() => layoutBracket(matches, slots), [matches, slots])
  const incoming = useMemo(() => feeders(matches), [matches])

  function fit() {
    const width = viewport.current?.clientWidth ?? 0
    if (width > 0) setZoom(clampZoom(width / layout.width))
  }

  // Score affiché : celui de la source pour un tournoi importé, sinon les points du serveur.
  function shownScore(participant: MatchParticipant): string | null {
    if (source) {
      const score = sourceScore(participant)
      return score === null ? null : formatPoints(lang, score)
    }
    return participant.rank !== null || participant.result !== null || participant.points !== 0
      ? formatPoints(lang, participant.points)
      : null
  }

  // Description complète du match pour les lecteurs d'écran (le visuel reste lisible seul).
  function describe(match: Match) {
    const number = display.numbers.get(match.id) ?? 0
    const people = orderedParticipants(match).map((participant) => {
      const parts = [display.identity(participant.participant_id).name]
      if (participant.rank !== null) parts.push(t('matches.rankValue', { rank: participant.rank }))
      const score = shownScore(participant)
      if (score !== null) parts.push(source ? `${t('external.competition.score')} ${score}` : `${score} ${t('matches.pointsUnit')}`)
      if (participant.result) parts.push(t(resultLabelKey(participant.result)))
      return parts.join(', ')
    })
    const waiting = openSlots(match, incoming.get(match.id) ?? [], capacity).map((slot) =>
      slot.kind === 'pending'
        ? t('matches.toBeDetermined')
        : t(slot.kind === 'winnerOf' ? 'matches.winnerOf' : 'matches.loserOf', { number: display.numbers.get(slot.match.id) ?? '?' }),
    )
    const loserNext = match.loser_next_match_id ? display.numbers.get(match.loser_next_match_id) : undefined
    return [
      t('matches.number', { number }),
      t(matchStatusLabelKey(match.status)),
      match.round === null ? t('matches.noRound') : t('matches.roundNumber', { round: match.round }),
      ...(match.bracket ? [t(bracketLabelKey(match.bracket))] : []),
      ...(isFinalReset(match) ? [t('matches.resetHint')] : []),
      ...(isBye(match) ? [t('matches.byeHint')] : []),
      ...people,
      ...waiting,
      ...(loserNext !== undefined ? [t('matches.loserGoesTo', { number: loserNext })] : []),
      t('matches.openDetails'),
    ].join(' · ')
  }

  return (
    <div className="grid gap-3">
      <div role="group" aria-label={t('matches.zoomControls')} className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          aria-label={t('matches.zoomOut')}
          disabled={zoom <= ZOOM_MIN}
          onClick={() => setZoom((value) => clampZoom(value - ZOOM_STEP))}
        >
          <Icon icon={ZoomOutAreaIcon} />
        </Button>
        <Button variant="outline" size="sm" aria-label={t('matches.resetZoom')} onClick={() => setZoom(1)}>
          <span aria-hidden="true" className="min-w-10 font-mono tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          aria-label={t('matches.zoomIn')}
          disabled={zoom >= ZOOM_MAX}
          onClick={() => setZoom((value) => clampZoom(value + ZOOM_STEP))}
        >
          <Icon icon={ZoomInAreaIcon} />
        </Button>
        <Button variant="outline" size="sm" onClick={fit}>
          <Icon icon={FitToScreenIcon} />
          {t('matches.fit')}
        </Button>
        <span role="status" className="sr-only">
          {t('matches.zoomLevel', { percent: Math.round(zoom * 100) })}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{t('matches.bracketHelp')}</p>
      {layout.edges.some((edge) => edge.kind === 'loser') ? (
        <ul aria-label={t('matches.legend')} className="flex flex-wrap gap-4 text-xs text-muted-foreground">
          <li className="flex items-center gap-2">
            <svg aria-hidden="true" width="28" height="6" className="text-foreground/40">
              <line x1="0" y1="3" x2="28" y2="3" stroke="currentColor" strokeWidth={2} />
            </svg>
            {t('matches.legendWinner')}
          </li>
          <li className="flex items-center gap-2">
            <svg aria-hidden="true" width="28" height="6" className="text-amber-600 dark:text-amber-400">
              <line x1="0" y1="3" x2="28" y2="3" stroke="currentColor" strokeWidth={2} strokeDasharray="5 4" />
            </svg>
            {t('matches.legendLoser')}
          </li>
        </ul>
      ) : null}

      <div
        ref={viewport}
        role="region"
        tabIndex={0}
        aria-label={t('matches.bracketCanvas')}
        className="relative max-h-[75vh] overflow-auto rounded-xl bg-background/60 ring-1 ring-foreground/10 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/20"
      >
        <div style={{ width: layout.width * zoom, height: layout.height * zoom }}>
          <div
            className="relative origin-top-left"
            style={{ width: layout.width, height: layout.height, transform: `scale(${zoom})` }}
          >
            <svg aria-hidden="true" data-bracket-edges="" width={layout.width} height={layout.height} className="absolute inset-0 text-foreground/30">
              {layout.edges.map((edge) => (
                <path
                  key={`${edge.from}-${edge.to}-${edge.kind}`}
                  d={edge.path}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  data-edge-kind={edge.kind}
                  className={edge.kind === 'loser' ? 'text-amber-600/60 dark:text-amber-400/60' : undefined}
                  strokeDasharray={edge.kind === 'loser' ? '6 5' : undefined}
                />
              ))}
            </svg>
            {layout.regions.map((region) => (
              <div key={region.region ?? 'none'} aria-hidden="true">
                {region.region || layout.regions.length > 1 ? (
                  <p className="absolute left-6 text-sm font-semibold" style={{ top: region.y + 8 }}>
                    {region.region ? t(bracketLabelKey(region.region)) : t('matches.bracket.none')}
                  </p>
                ) : null}
                {region.rounds.map((column) => (
                  <p
                    key={column.round ?? 'none'}
                    className="absolute text-xs font-medium tracking-wide text-muted-foreground uppercase"
                    style={{ left: column.x, top: region.y + 40 }}
                  >
                    {column.round === null ? t('matches.noRound') : t('matches.roundNumber', { round: column.round })}
                  </p>
                ))}
              </div>
            ))}
            {layout.nodes.map((node) => {
              const { match } = node
              const waiting = openSlots(match, incoming.get(match.id) ?? [], capacity)
              const lines = [...orderedParticipants(match).map((participant) => ({ participant })), ...waiting.map((slot) => ({ slot }))].slice(0, slots)
              return (
                <Link
                  key={match.id}
                  to={display.matchPath(match)}
                  data-match-id={match.id}
                  className={cn(
                    'absolute grid content-start gap-1 rounded-xl bg-card p-2 text-sm shadow-sm ring-1 ring-foreground/15 outline-none hover:ring-primary focus-visible:ring-3 focus-visible:ring-ring',
                    match.status === 'ongoing' && 'ring-2 ring-violet-500/60',
                    match.status === 'cancelled' && 'border border-dashed',
                    display.highlightId === match.id && 'ring-3 ring-amber-500',
                  )}
                  style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
                >
                  {/* Nom accessible complet ; le visuel ci-dessous, abrégé, est masqué aux lecteurs d'écran. */}
                  <span className="sr-only">{describe(match)}</span>
                  <span aria-hidden="true" className="grid content-start gap-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5 font-semibold">
                        {t('matches.number', { number: display.numbers.get(match.id) ?? 0 })}
                        {isFinalReset(match) ? (
                          <span className="rounded bg-amber-100 px-1.5 text-[0.65rem] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-100">
                            {t('matches.reset')}
                          </span>
                        ) : null}
                        {isBye(match) ? (
                          <span className="rounded bg-sky-100 px-1.5 text-[0.65rem] font-semibold text-sky-900 dark:bg-sky-500/20 dark:text-sky-100">
                            {t('matches.bye')}
                          </span>
                        ) : null}
                        {match.best_of > 1 ? <span className="font-mono text-[0.7rem] text-muted-foreground">BO{match.best_of}</span> : null}
                      </span>
                      <MatchStatusBadge status={match.status} className="px-2 text-[0.7rem]" />
                    </span>
                    {lines.map((line, index) =>
                      'participant' in line ? (
                        <span
                          key={line.participant.participant_id}
                          className={cn('flex h-7 min-w-0 items-center gap-2 border-t pt-1', line.participant.result === 'win' && 'font-semibold')}
                        >
                          <span className="w-6 shrink-0 font-mono text-xs text-muted-foreground">
                            {line.participant.rank !== null ? `#${line.participant.rank}` : ''}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{display.identity(line.participant.participant_id).name}</span>
                          {shownScore(line.participant) !== null ? (
                            <span className="shrink-0 font-mono text-xs tabular-nums">{shownScore(line.participant)}</span>
                          ) : null}
                          {line.participant.result ? <ResultBadge result={line.participant.result} className="px-1.5 text-[0.65rem]" /> : null}
                        </span>
                      ) : (
                        <span key={`slot-${index}`} className="flex h-7 min-w-0 items-center gap-2 border-t pt-1 text-sm">
                          <span className="w-6 shrink-0" />
                          <SlotLabel slot={line.slot} numbers={display.numbers} />
                        </span>
                      ),
                    )}
                    {lines.length === 0 ? <span className="border-t pt-1 text-xs text-muted-foreground">{t('matches.noParticipants')}</span> : null}
                  </span>
                </Link>
              )
            })}
            {layout.nodes.map((node) => (
              <BracketPrediction
                key={node.match.id}
                match={node.match}
                number={display.numbers.get(node.match.id) ?? 0}
                nameOf={(id) => display.identity(id).name}
                left={node.x}
                top={node.y + node.height + 2}
                width={node.width}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
