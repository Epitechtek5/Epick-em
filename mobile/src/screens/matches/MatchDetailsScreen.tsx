import { useTournamentSource } from '@/features/tournaments/source-context';
import HelpCircleIcon from '@hugeicons/core-free-icons/HelpCircleIcon';
import HierarchySquare01Icon from '@hugeicons/core-free-icons/HierarchySquare01Icon';
import { Icon } from '@/components/ui/icon';
import { MenuRow, SegmentBar } from '@/components/ui/navigation';
import { TourAnchor } from '@/features/guide/Tour';
import { MatchActivityPanel } from '@/components/matches/MatchActivityPanel';
import { MatchGames } from '@/components/matches/MatchGames';
import { MatchPredictionPanel } from '@/components/matches/MatchPredictionPanel';
import { useApiAvailable } from '@/lib/api-availability';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from '@/i18n';
import { useAuth } from '@/features/auth/session';
import { useMatchContext } from '@/features/matches/context';
import { useMatchAction } from '@/features/matches/use-match-action';
import { matchApi } from '@/features/matches/api';
import { elimination, playable } from '@/features/matches/validation';
import type { TournamentStep } from '@/features/steps/types';
import { MatchPage, MatchState } from '@/components/matches/MatchPage';
import {
  MatchScoreboard,
  ParticipantStats,
} from '@/components/matches/MatchScoreboard';
import { matchNumber } from '@/components/matches/MatchCard';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { FormMessage } from '@/components/ui/feedback';
import { useTournamentAccess } from '@/features/tournaments/use-tournament-access';

export default function MatchDetailsScreen() {
  const { t, i18n } = useTranslation();
  const source = useTournamentSource();
  const { token, user } = useAuth();
  const state = useMatchContext(undefined, undefined, undefined, 'detail');
  const available = useApiAvailable();
  const readOnly = !available || Boolean(state.error);
  const action = useMatchAction(readOnly);
  const [section, setSection] = useState<'score' | 'games' | 'follow'>('score');
  const [showManagement, setShowManagement] = useState(false);
  const [notice, setNotice] = useState('');
  const [nextStep, setNextStep] = useState<TournamentStep | null>(null);
  const { data, tournamentId, stepId } = state;
  const { canReferee } = useTournamentAccess(tournamentId);

  if (!data?.match || !token) {
    return <MatchState {...state} />;
  }

  const match = data.match;
  const { id } = match;
  const showPredictionHero =
    section === 'score' &&
    !readOnly &&
    match.status === 'scheduled' &&
    data.step.match_type === 'duel' &&
    match.participants.length === 2 &&
    match.participants.every(
      (entry) =>
        entry.points === 0 &&
        entry.rank === null &&
        entry.result === null &&
        !entry.games_won,
    );
  const params = { tournamentId, stepId, matchId: id };
  const api = matchApi(token, tournamentId, stepId);
  const canManage = canReferee && data.step.status === 'ongoing';
  const modified = Date.parse(match.updated_at);
  const lastUpdate = Number.isFinite(modified) ? modified : state.lastReadAt;
  const isOpen = match.status === 'scheduled' || match.status === 'ongoing';
  const hasSeries = (match.best_of ?? 1) > 1 || Boolean(match.games?.length);
  const hasLegacyResults = match.participants.some(
    (participant) =>
      participant.rank !== null || Object.keys(participant.stats).length > 0,
  );
  const showLegacyControls =
    !hasSeries && (hasLegacyResults || user?.role !== 'admin');
  const canPlay = playable(data.step, match.participants.length);

  function openDetails(matchId: string) {
    router.push({
      pathname:
        '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]',
      params: { ...params, matchId },
    });
  }

  function confirm(target: 'ongoing' | 'finished' | 'cancelled' | 'delete') {
    const label = t('matches.action.' + target);

    Alert.alert(label, t('matches.confirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: label,
        style:
          target === 'cancelled' || target === 'delete'
            ? 'destructive'
            : 'default',
        onPress: () => {
          void action.run(async () => {
            if (target === 'delete') {
              await api.remove(id);
              router.replace({
                pathname:
                  '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches',
                params: { tournamentId, stepId },
              });
              return;
            }

            const outcome = await api.transition(id, target);
            setNextStep(outcome.step_closed?.next_step ?? null);
            setNotice(
              outcome.step_closed ? 'matches.closed' : 'matches.updated',
            );
            await state.reload();
          });
        },
      },
    ]);
  }

  const navigation = (
    <View className="flex-row items-center gap-2">
      <View className="flex-1">
        <SegmentBar
          selected={section}
          onSelect={setSection}
          options={(source
            ? (['score'] as const)
            : (['score', 'games', 'follow'] as const)
          ).map((key) => ({ key, label: t('navigation.' + key) }))}
        />
      </View>
      <TourAnchor name="help">
        <Button
          accessibilityLabel={t('navigation.help')}
          className="h-12 w-12"
          size="icon"
          variant="ghost"
          onPress={() =>
            router.push({ pathname: '/help', params: { article: 'report' } })
          }
        >
          <Icon icon={HelpCircleIcon} tone="primary" />
        </Button>
      </TourAnchor>
    </View>
  );

  return (
    <MatchPage>
      {readOnly && (
        <View className="gap-1">
          <FormMessage>{t('navigation.cachedScore')}</FormMessage>
          {lastUpdate !== undefined && (
            <Text variant="muted">
              {t('navigation.updated', {
                date: new Date(lastUpdate).toLocaleString(i18n.language),
              })}
            </Text>
          )}
          <Button
            variant="outline"
            disabled={state.refreshing}
            onPress={() => void state.reload(true)}
          >
            <Text>{t('common.retry')}</Text>
          </Button>
        </View>
      )}
      {action.error ? <FormMessage>{t(action.error)}</FormMessage> : null}
      {notice ? <FormMessage success>{t(notice)}</FormMessage> : null}

      {!showPredictionHero ? navigation : null}
      {!showPredictionHero ? (
        <MatchScoreboard match={match} data={data} />
      ) : null}
      {match.status === 'ongoing' &&
        !readOnly &&
        (state.live ? (
          <Text className="font-semibold text-primary">
            {t('predictions.live')}
          </Text>
        ) : (
          Number.isFinite(Date.parse(match.updated_at)) && (
            <Text variant="muted">
              {t('navigation.updated', {
                date: new Date(match.updated_at).toLocaleString(i18n.language),
              })}
            </Text>
          )
        ))}
      {section === 'games' && !source && (
        <MatchGames
          match={match}
          data={data}
          readOnly={readOnly}
          onCreated={state.reload}
        />
      )}
      {section === 'follow' && !source && (
        <MatchActivityPanel
          {...params}
          status={match.status}
          readOnly={readOnly}
        />
      )}
      {section === 'score' && (
        <>
          <MatchPredictionPanel
            key={match.id}
            tournamentId={tournamentId}
            match={match}
            type={data.step.match_type}
            names={data.names}
            identities={data.identities}
            heroStep={showPredictionHero ? data.step : undefined}
            readOnly={readOnly}
          />
          {showPredictionHero ? navigation : null}
          {elimination(data.step) && data.step.match_type === 'duel' && (
            <MenuRow
              icon={HierarchySquare01Icon}
              label={t('navigation.openTree')}
              onPress={() =>
                router.push({
                  pathname:
                    '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches',
                  params: { tournamentId, stepId },
                })
              }
            />
          )}

          {match.next_match_id ? (
            <Button
              variant="outline"
              onPress={() => openDetails(match.next_match_id!)}
            >
              <Text>
                {t('matches.next')} ·{' '}
                {t('matches.number', {
                  number:
                    match.context?.numbers[match.next_match_id] ??
                    matchNumber(data.matches, match.next_match_id) ??
                    '?',
                })}
              </Text>
            </Button>
          ) : null}

          {nextStep ? (
            <Button
              variant="outline"
              onPress={() =>
                router.push({
                  pathname:
                    '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]',
                  params: { tournamentId, stepId: nextStep.id },
                })
              }
            >
              <Text>
                {t('steps.position', { position: nextStep.position })} ·{' '}
                {t('steps.status.' + nextStep.status)}
              </Text>
            </Button>
          ) : null}

          {canManage && isOpen && showLegacyControls ? (
            <View className="gap-3 rounded-xl border border-border bg-card p-4">
              <Text className="text-base font-semibold">
                {t('matches.manage')}
              </Text>

              {match.status === 'scheduled' && !hasSeries ? (
                <Button
                  disabled={action.busy || !canPlay}
                  onPress={() => confirm('ongoing')}
                >
                  <Text>{t('matches.action.ongoing')}</Text>
                </Button>
              ) : null}

              <Button
                disabled={action.busy || match.participants.length === 0}
                variant={match.status === 'scheduled' ? 'outline' : 'default'}
                onPress={() =>
                  router.push({
                    pathname:
                      '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]/results',
                    params,
                  })
                }
              >
                <Text>{t('matches.results')}</Text>
              </Button>

              {match.status === 'ongoing' ? (
                <Button
                  variant="outline"
                  disabled={action.busy || !canPlay}
                  onPress={() => confirm('finished')}
                >
                  <Text>{t('matches.action.finished')}</Text>
                </Button>
              ) : null}
            </View>
          ) : null}

          {match.participants.some(
            (participant) => Object.keys(participant.stats).length > 0,
          ) ? (
            <View className="gap-3">
              <Text className="text-lg font-semibold">
                {t('matches.stats')}
              </Text>
              {match.participants.map((score) => (
                <ParticipantStats
                  key={score.participant_id}
                  score={score}
                  data={data}
                />
              ))}
            </View>
          ) : null}

          {canManage && match.status !== 'finished' ? (
            <View className="gap-2 border-t border-border pt-4">
              <Button
                variant="ghost"
                accessibilityState={{ expanded: showManagement }}
                onPress={() => setShowManagement(!showManagement)}
              >
                <Text>
                  {t('matches.manage')} {showManagement ? '−' : '+'}
                </Text>
              </Button>

              {showManagement ? (
                <View className="gap-2">
                  {isOpen ? (
                    <Button
                      variant="outline"
                      disabled={action.busy}
                      onPress={() =>
                        router.push({
                          pathname:
                            '/(authenticated)/tournaments/[tournamentId]/steps/[stepId]/matches/[matchId]/edit',
                          params,
                        })
                      }
                    >
                      <Text>{t('matches.edit')}</Text>
                    </Button>
                  ) : null}

                  {match.status === 'scheduled' && !hasSeries ? (
                    <Button
                      variant="outline"
                      disabled={action.busy || !canPlay}
                      onPress={() => confirm('finished')}
                    >
                      <Text>{t('matches.action.finished')}</Text>
                    </Button>
                  ) : null}

                  {isOpen ? (
                    <Button
                      variant="outline"
                      disabled={action.busy}
                      onPress={() => confirm('cancelled')}
                    >
                      <Text>{t('matches.action.cancelled')}</Text>
                    </Button>
                  ) : null}

                  <Button
                    variant="destructive"
                    disabled={action.busy}
                    onPress={() => confirm('delete')}
                  >
                    <Text>{t('matches.action.delete')}</Text>
                  </Button>
                </View>
              ) : null}
            </View>
          ) : null}
        </>
      )}
    </MatchPage>
  );
}
