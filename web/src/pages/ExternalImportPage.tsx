import { ArrowLeft01Icon, CheckListIcon, CloudDownloadIcon, GameController03Icon, Link01Icon, Search01Icon, Task01Icon } from '@hugeicons/core-free-icons'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { Chip, EmptyState, HERO_BACK, PageHero, SectionCard } from '@/components/common/page-blocks'
import { SourceLink } from '@/components/external/SourceBadge'
import { TextField } from '@/components/form/TextField'
import { StateMessage } from '@/components/games/StateMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { SearchableSelect } from '@/components/ui/searchable-select'
import {
  importExternalTournament,
  listConnectors,
  resolveExternalTournament,
  searchExternalTournaments,
} from '@/features/external/api'
import { externalErrorKey } from '@/features/external/errors'
import { formatUnix, missingCapabilities, safeSourceUrl } from '@/features/external/format'
import { capabilityLabelKey, competitionStateLabelKey } from '@/features/external/labels'
import {
  DATA_CAPABILITIES,
  EVENTS_MAX,
  NAME_MAX,
  QUERY_MAX,
  QUERY_MIN,
  URL_MAX,
  type Connector,
  type ExternalEventReference,
  type ExternalReference,
  type ResolvedTournament,
} from '@/features/external/types'
import { listAllGames } from '@/features/games/api'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useI18n, type MessageKey } from '@/i18n/context'
import { ApiError } from '@/lib/api/http'
import { useAuth } from '@/lib/auth/auth-context'

// Import d'un tournoi externe (administrateurs) : recherche par nom ou par adresse, choix des
// épreuves, aperçu des données disponibles et manquantes, confirmation. Les sources et ce qu'elles
// savent faire viennent du serveur (GET /connectors) : aucune règle propre à un fournisseur ici.
export default function ExternalImportPage() {
  const { t } = useI18n()
  useDocumentTitle(t('external.import.title'))
  const { state, reload } = useAsyncResource((signal) => listConnectors(signal), [])
  const [resolved, setResolved] = useState<{ url: string; value: ResolvedTournament } | null>(null)
  const connectors = state.status === 'success' ? state.data : []

  return (
    <div className="grid w-full max-w-5xl gap-6 self-start">
      <PageHero
        icon={CloudDownloadIcon}
        title={t('external.import.title')}
        description={t('external.import.description')}
        back={
          <Link to="/tournaments/external-imports" className={HERO_BACK}>
            <Icon icon={ArrowLeft01Icon} size={16} />
            {t('external.imports.title')}
          </Link>
        }
      />
      {state.status === 'loading' ? <StateMessage kind="loading">{t('common.loading')}</StateMessage> : null}
      {state.status === 'error' ? (
        <StateMessage
          kind="error"
          action={
            <Button variant="outline" size="sm" onClick={reload}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(externalErrorKey(state.error))}
        </StateMessage>
      ) : null}
      {state.status === 'success' && connectors.length === 0 ? (
        <EmptyState icon={CloudDownloadIcon}>{t('external.import.noConnectors')}</EmptyState>
      ) : null}
      {connectors.length > 0 ? (
        resolved ? (
          <Selection
            url={resolved.url}
            resolved={resolved.value}
            connector={connectors.find((item) => item.id === resolved.value.tournament.provider)}
            onBack={() => setResolved(null)}
          />
        ) : (
          <Discovery connectors={connectors} onResolved={(url, value) => setResolved({ url, value })} />
        )
      ) : null}
    </div>
  )
}

// Une opération à la fois, avec son erreur ; rien n'est écrit après un démontage.
function useOperation() {
  const { refreshRole } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<MessageKey | null>(null)
  const lock = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function run<T>(operation: () => Promise<T>, done: (value: T) => void) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(null)
    try {
      const value = await operation()
      if (mounted.current) done(value)
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403) void refreshRole()
      if (mounted.current) setError(externalErrorKey(caught))
    } finally {
      lock.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return { busy, error, run }
}

function Discovery({
  connectors,
  onResolved,
}: {
  connectors: readonly Connector[]
  onResolved: (url: string, value: ResolvedTournament) => void
}) {
  const { t, lang } = useI18n()
  const { busy, error, run } = useOperation()
  const searchable = connectors.filter((connector) => connector.capabilities.search)
  const byUrl = connectors.filter((connector) => connector.capabilities.url_resolution)
  const [url, setUrl] = useState('')
  const [urlError, setUrlError] = useState<MessageKey | null>(null)
  const [query, setQuery] = useState('')
  const [queryError, setQueryError] = useState<MessageKey | null>(null)
  const [providerId, setProviderId] = useState('')
  const provider = searchable.find((connector) => connector.id === providerId) ?? searchable[0]
  const [results, setResults] = useState<{ source: Connector; items: ExternalReference[] } | null>(null)

  const resolve = (target: string) =>
    void run(
      () => resolveExternalTournament(target),
      (value) => onResolved(target.trim(), value),
    )

  function submitUrl(event: FormEvent) {
    event.preventDefault()
    const invalid = url.trim() === '' || url.trim().length > URL_MAX
    setUrlError(invalid ? 'external.import.urlRequired' : null)
    if (!invalid) resolve(url)
  }

  function submitQuery(event: FormEvent) {
    event.preventDefault()
    const length = [...query.trim()].length
    const invalid = length < QUERY_MIN || length > QUERY_MAX
    setQueryError(invalid ? 'external.errors.query' : null)
    if (invalid || !provider) return
    setResults(null)
    void run(
      () => searchExternalTournaments(provider.id, query),
      (items) => setResults({ source: provider, items }),
    )
  }

  return (
    <>
      {error ? <StateMessage kind="error">{t(error)}</StateMessage> : null}
      {busy ? <StateMessage kind="loading">{t('external.import.searching')}</StateMessage> : null}
      {byUrl.length > 0 ? (
        <SectionCard
          id="import-url-title"
          icon={Link01Icon}
          title={t('external.import.byUrl')}
          subtitle={t('external.import.sources', { names: byUrl.map((connector) => connector.display_name).join(', ') })}
        >
          <form noValidate onSubmit={submitUrl} className="grid gap-3">
            <TextField
              id="external-url"
              type="url"
              inputMode="url"
              autoComplete="off"
              label={t('external.import.url')}
              hint={t('external.import.urlHint')}
              value={url}
              maxLength={URL_MAX}
              disabled={busy}
              error={urlError ? t(urlError) : undefined}
              onChange={(event) => setUrl(event.target.value)}
            />
            <div>
              <Button type="submit" disabled={busy}>
                <Icon icon={Search01Icon} />
                {t('external.import.findUrl')}
              </Button>
            </div>
          </form>
        </SectionCard>
      ) : null}
      {provider ? (
        <SectionCard id="import-search-title" icon={Search01Icon} title={t('external.import.byName')}>
          <form noValidate role="search" aria-label={t('external.import.byName')} onSubmit={submitQuery} className="grid gap-3">
            {searchable.length > 1 ? (
              <div className="grid gap-2">
                <Label htmlFor="external-provider">{t('external.import.source')}</Label>
                <NativeSelect
                  id="external-provider"
                  value={provider.id}
                  disabled={busy}
                  onChange={(event) => {
                    setProviderId(event.target.value)
                    setResults(null)
                  }}
                >
                  {searchable.map((connector) => (
                    <option key={connector.id} value={connector.id}>
                      {connector.display_name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : null}
            <TextField
              id="external-query"
              type="search"
              label={t('external.import.name')}
              hint={t('external.import.sources', { names: provider.display_name })}
              value={query}
              maxLength={QUERY_MAX}
              disabled={busy}
              error={queryError ? t(queryError) : undefined}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div>
              <Button type="submit" disabled={busy}>
                <Icon icon={Search01Icon} />
                {t('external.import.search')}
              </Button>
            </div>
          </form>
          {results && results.items.length === 0 ? (
            <EmptyState icon={Search01Icon}>{t('external.import.noResults')}</EmptyState>
          ) : null}
          {results && results.items.length > 0 ? (
            <>
              <p role="status" className="sr-only">
                {t('external.import.resultCount', { count: results.items.length })}
              </p>
              <ul aria-label={t('external.import.results')} className="grid gap-2">
                {results.items.map((item) => (
                  <li
                    key={`${item.provider}:${item.external_id}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-3 ring-1 ring-foreground/10"
                  >
                    <div className="grid min-w-0 gap-0.5">
                      <span className="font-semibold break-words">{item.name}</span>
                      <span className="text-sm text-muted-foreground">
                        {t('tournaments.startDate')}{t('common.colon')} {formatUnix(lang, item.starts_at) ?? t('external.notProvided')}
                      </span>
                    </div>
                    {item.url ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        aria-label={t('external.import.chooseFor', { name: item.name })}
                        onClick={() => resolve(item.url!)}
                      >
                        {t('external.import.choose')}
                      </Button>
                    ) : (
                      <span className="text-sm text-muted-foreground">{t('external.import.noUrl')}</span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </SectionCard>
      ) : null}
    </>
  )
}

// Choix des épreuves et du jeu local, puis aperçu et confirmation.
function Selection({
  url,
  resolved,
  connector,
  onBack,
}: {
  url: string
  resolved: ResolvedTournament
  connector: Connector | undefined
  onBack: () => void
}) {
  const { t, lang } = useI18n()
  const navigate = useNavigate()
  const { busy, error, run } = useOperation()
  const { tournament, events } = resolved
  const games = useAsyncResource((signal) => listAllGames(signal), [])
  const gameList = games.state.status === 'success' ? games.state.data : []
  const [selected, setSelected] = useState<string[]>([])
  const [gameId, setGameId] = useState('')
  const [name, setName] = useState('')
  const [review, setReview] = useState(false)
  const [checked, setChecked] = useState(false)
  const sourceName = connector?.display_name ?? tournament.provider
  const chosen = events.filter((event) => selected.includes(event.external_id))
  const eventsError = checked && selected.length === 0
  const gameError = checked && !gameId
  // Le focus suit l'écran affiché (choix ou aperçu) pour les lecteurs d'écran.
  const heading = useRef<HTMLDivElement>(null)
  useEffect(() => heading.current?.focus(), [review])

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    setChecked(true)
    if (selected.length > 0 && gameId) setReview(true)
  }

  function confirm() {
    void run(
      () =>
        importExternalTournament({
          url,
          event_ids: selected,
          game_id: gameId,
          ...(name.trim() ? { name: name.trim() } : {}),
        }),
      (imported) => {
        const notice = { key: 'external.import.done', params: { name: imported.name, source: sourceName } }
        navigate(imported.tournament_id ? `/tournaments/${imported.tournament_id}` : '/tournaments/external-imports', {
          replace: true,
          state: { notice },
        })
      },
    )
  }

  const overview = (
    <SectionCard
      id="import-tournament-title"
      icon={CloudDownloadIcon}
      title={tournament.name}
      subtitle={t('external.import.sources', { names: sourceName })}
      actions={
        <Button variant="outline" size="sm" disabled={busy} onClick={onBack}>
          <Icon icon={ArrowLeft01Icon} />
          {t('external.import.newSearch')}
        </Button>
      }
    >
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        {(
          [
            ['tournaments.startDate', formatUnix(lang, tournament.starts_at)],
            ['tournaments.endDate', formatUnix(lang, tournament.ends_at)],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{t(label)}</dt>
            <dd className="font-medium">{value ?? t('external.notProvided')}</dd>
          </div>
        ))}
        <div>
          <dt className="text-muted-foreground">{t('external.import.original')}</dt>
          <dd>
            {safeSourceUrl(tournament.url) ? <SourceLink url={tournament.url} label={t('external.openSource', { source: sourceName })} /> : t('external.notProvided')}
          </dd>
        </div>
      </dl>
    </SectionCard>
  )

  if (resolved.already_imported) {
    return (
      <>
        {overview}
        <StateMessage
          kind="empty"
          action={
            <Link to={`/tournaments/${resolved.already_imported}`} className={buttonVariants({ size: 'sm' })}>
              {t('external.imports.view')}
            </Link>
          }
        >
          {t('external.errors.alreadyImported')}
        </StateMessage>
      </>
    )
  }

  return (
    <div ref={heading} tabIndex={-1} className="grid gap-6 outline-none">
      {overview}
      {error ? (
        <StateMessage
          kind="error"
          action={
            error === 'external.errors.timeout' ? (
              <Link to="/tournaments/external-imports" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                {t('external.imports.title')}
              </Link>
            ) : undefined
          }
        >
          {t(error)}
        </StateMessage>
      ) : null}
      {review ? (
        <>
          <SectionCard id="import-review-title" icon={Task01Icon} title={t('external.import.review')} subtitle={t('external.import.reviewHint')}>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">{t('external.import.localName')}</dt>
                <dd className="font-medium break-words">{name.trim() || tournament.name}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('external.import.localGame')}</dt>
                <dd className="font-medium">{gameList.find((game) => game.id === gameId)?.name}</dd>
              </div>
            </dl>
            <ul aria-label={t('external.import.selectedEvents')} className="grid gap-3 md:grid-cols-2">
              {chosen.map((event) => (
                <li key={event.external_id} className="grid content-start gap-2 rounded-xl p-4 ring-1 ring-foreground/10">
                  <h3 className="font-semibold break-words">{event.name}</h3>
                  <EventFacts event={event} />
                </li>
              ))}
            </ul>
            <Coverage connector={connector} sourceName={sourceName} />
            <p className="rounded-xl bg-muted/50 px-4 py-3 text-sm">{t('external.import.notice', { source: sourceName })}</p>
          </SectionCard>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={confirm}>
              <Icon icon={CloudDownloadIcon} />
              {t(busy ? 'external.import.importing' : 'external.import.confirm')}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setReview(false)}>
              {t('external.import.edit')}
            </Button>
          </div>
          {busy ? <p role="status" className="sr-only">{t('external.import.importing')}</p> : null}
        </>
      ) : (
        <form noValidate onSubmit={submit} className="grid gap-6">
          <SectionCard id="import-events-title" icon={CheckListIcon} title={t('external.import.events')} subtitle={t('external.import.eventsHint', { max: EVENTS_MAX })}>
            {events.length === 0 ? (
              <EmptyState icon={CheckListIcon}>{t('external.import.noEvents')}</EmptyState>
            ) : (
              <fieldset aria-describedby={eventsError ? 'import-events-error' : undefined} className="grid gap-2 md:grid-cols-2">
                <legend className="sr-only">{t('external.import.events')}</legend>
                {events.map((event) => {
                  const on = selected.includes(event.external_id)
                  return (
                    <label
                      key={event.external_id}
                      className="flex cursor-pointer items-start gap-3 rounded-xl p-4 ring-1 ring-foreground/10 has-checked:bg-primary/5 has-checked:ring-2 has-checked:ring-primary"
                    >
                      <input
                        type="checkbox"
                        className="mt-1 size-4 accent-primary"
                        checked={on}
                        disabled={!on && selected.length >= EVENTS_MAX}
                        onChange={() => toggle(event.external_id)}
                      />
                      <span className="grid min-w-0 gap-1">
                        <span className="font-semibold break-words">{event.name}</span>
                        <EventFacts event={event} />
                      </span>
                    </label>
                  )
                })}
              </fieldset>
            )}
            {eventsError && events.length > 0 ? (
              <p id="import-events-error" role="alert" className="text-sm text-destructive">
                <span className="font-medium">{t('common.error')}</span> {t('external.errors.events')}
              </p>
            ) : null}
          </SectionCard>
          <SectionCard id="import-local-title" icon={GameController03Icon} title={t('external.import.local')}>
            <div className="grid gap-2">
              <Label htmlFor="external-game">{t('external.import.localGame')}</Label>
              <SearchableSelect
                id="external-game"
                options={gameList.map((game) => ({ value: game.id, label: game.name }))}
                value={gameId}
                placeholder={t('external.import.chooseGame')}
                noResultsLabel={t('common.noResults')}
                required
                disabled={games.state.status !== 'success'}
                aria-invalid={gameError || undefined}
                aria-describedby={gameError ? 'external-game-error' : undefined}
                onChange={setGameId}
              />
              {games.state.status === 'error' ? (
                <StateMessage
                  kind="error"
                  action={
                    <Button variant="outline" size="sm" onClick={games.reload}>
                      {t('common.retry')}
                    </Button>
                  }
                >
                  {t('teams.errors.gamesUnavailable')}
                </StateMessage>
              ) : null}
              {gameError ? (
                <p id="external-game-error" role="alert" className="text-sm text-destructive">
                  <span className="font-medium">{t('common.error')}</span> {t('external.errors.game')}
                </p>
              ) : null}
            </div>
            <TextField
              id="external-name"
              label={t('external.import.localName')}
              hint={t('external.import.localNameHint')}
              placeholder={tournament.name}
              value={name}
              maxLength={NAME_MAX}
              required={false}
              onChange={(event) => setName(event.target.value)}
            />
          </SectionCard>
          <div>
            <Button type="submit" disabled={events.length === 0}>
              {t('external.import.review')}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}

// Ce que la source indique d'une épreuve avant l'import ; ce qu'elle n'indique pas est écrit.
function EventFacts({ event }: { event: ExternalEventReference }) {
  const { t, lang } = useI18n()
  const missing = t('external.notProvided')
  return (
    <span className="grid gap-0.5 text-sm text-muted-foreground">
      <span>{t('tournaments.game')}{t('common.colon')} {event.game ?? missing}</span>
      <span>{t('tournaments.startDate')}{t('common.colon')} {formatUnix(lang, event.starts_at) ?? missing}</span>
      <span>
        {t('external.import.entrantCount')}{t('common.colon')} {event.entrant_count ?? missing}
      </span>
      <span>{t(competitionStateLabelKey(event.state))}</span>
    </span>
  )
}

// Données que la source sait fournir, et celles qu'elle ne fournit pas.
function Coverage({ connector, sourceName }: { connector: Connector | undefined; sourceName: string }) {
  const { t } = useI18n()
  if (!connector) return null
  const missing = missingCapabilities(connector.capabilities)
  const available = DATA_CAPABILITIES.filter((capability) => !missing.includes(capability))
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {(
        [
          ['external.import.available', available],
          ['external.import.unsupported', missing],
        ] as const
      ).map(([label, items]) => (
        <div key={label} className="grid content-start gap-2">
          <h3 className="text-sm font-semibold">{t(label, { source: sourceName })}</h3>
          {items.length > 0 ? (
            <ul aria-label={t(label, { source: sourceName })} className="flex flex-wrap gap-2">
              {items.map((item) => (
                <li key={item}>
                  <Chip>{t(capabilityLabelKey(item))}</Chip>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('external.import.none')}</p>
          )}
        </div>
      ))}
    </div>
  )
}
