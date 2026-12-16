import { useState } from 'react';
import { ScrollView, View, RefreshControl } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import TrophyIcon from '@hugeicons/core-free-icons/TrophyIcon';
import Mail01Icon from '@hugeicons/core-free-icons/Mail01Icon';
import Logout01Icon from '@hugeicons/core-free-icons/Logout01Icon';
import { ArenaBackground } from '@/components/agenda/HomeMatchHero';
import { GroupPicks } from '@/components/predictions/GroupPicks';
import { SpectatorEmblem } from '@/components/predictions/Podium';
import { StepOptionSelect } from '@/components/steps/option-select';
import { Button } from '@/components/ui/button';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { Icon } from '@/components/ui/icon';
import { MenuRow } from '@/components/ui/navigation';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import { predictionError } from '@/features/predictions/api';
import { spectatorsApi } from '@/features/spectators/api';
import { useTranslation } from '@/i18n';

const load = (token: string) => spectatorsApi(token).groups();
export default function GroupsScreen() {
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const [selected, setSelected] = useState(groupId);
  const [confirming, setConfirming] = useState<string>();
  const [leaving, setLeaving] = useState(false);
  const [failure, setFailure] = useState('');
  const { token, user } = useAuth();
  const { t } = useTranslation();
  const { data, loading, refreshing, error, reload, setData } = useGameResource(
    load,
    predictionError,
  );
  const group = selected
    ? data?.find((item) => item.id === selected)
    : data?.[0];
  async function leave() {
    if (
      !token ||
      !user ||
      !group ||
      user.id === group.owner_id ||
      confirming !== group.id ||
      leaving
    )
      return;
    setLeaving(true);
    setFailure('');
    try {
      await spectatorsApi(token).leave(group.id, user.id);
      setData(
        (groups) => groups?.filter((item) => item.id !== group.id) ?? null,
      );
      setSelected(undefined);
    } catch (caught) {
      setFailure(predictionError(caught));
      await reload(false, true);
    } finally {
      setLeaving(false);
      setConfirming(undefined);
    }
  }
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-3 px-4 pt-4 pb-12"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void reload(true, true)}
        />
      }
    >
      {data && data.length > 1 && (
        <StepOptionSelect
          hideLabel
          label={t('spectators.groups')}
          disabled={leaving || !!confirming}
          value={group?.id ?? ''}
          options={data.map((item) => item.id)}
          labelFor={(id) =>
            data.find((item) => item.id === id)?.name ??
            t('spectators.unavailable')
          }
          onSelect={setSelected}
        />
      )}
      {failure && <FormMessage>{t(failure)}</FormMessage>}
      {group && !error ? (
        <>
          <View className="items-center gap-2 overflow-hidden rounded-2xl p-6">
            <ArenaBackground />
            <SpectatorEmblem id={group.id} name={group.name} large />
            <Text
              accessibilityRole="header"
              className="text-center text-2xl font-bold text-white"
            >
              {group.name}
            </Text>
            <Text className="text-sm text-violet-100">
              {t('spectators.members', { count: group.members.length })}
            </Text>
          </View>
          {confirming === group.id ? (
            <>
              <Text accessibilityRole="header" className="text-xl font-bold">
                {t('spectators.confirm')}
              </Text>
              <Text variant="muted">{t('spectators.warning')}</Text>
              <Button
                variant="outline"
                disabled={leaving}
                onPress={() => void leave()}
              >
                <Icon icon={Logout01Icon} tone="destructive" />
                <Text className="text-destructive">
                  {t('spectators.leave')}
                </Text>
              </Button>
              <Button
                variant="ghost"
                disabled={leaving}
                onPress={() => setConfirming(undefined)}
              >
                <Text>{t('common.cancel')}</Text>
              </Button>
            </>
          ) : (
            <>
              <MenuRow
                tint="amber"
                icon={TrophyIcon}
                label={t('spectators.title')}
                onPress={() =>
                  router.push({
                    pathname: '/(authenticated)/leaderboard',
                    params: { scope: 'group', groupId: group.id },
                  })
                }
              />
              <GroupPicks key={group.id} groupId={group.id} />
              {user && user.id !== group.owner_id && (
                <Button
                  variant="ghost"
                  disabled={leaving}
                  onPress={() => setConfirming(group.id)}
                >
                  <Icon icon={Logout01Icon} tone="destructive" />
                  <Text className="text-destructive">
                    {t('spectators.leave')}
                  </Text>
                </Button>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <ScreenState
            loading={loading}
            error={!!error}
            message={t(
              error ||
                (loading
                  ? 'common.loading'
                  : selected
                    ? 'spectators.unavailable'
                    : 'friendPicks.noGroups'),
            )}
            onRetry={error ? () => void reload() : undefined}
          />
          <MenuRow
            label={t('invitations.title')}
            icon={Mail01Icon}
            tint="amber"
            onPress={() => router.push('/(authenticated)/invitations')}
          />
        </>
      )}
    </ScrollView>
  );
}
