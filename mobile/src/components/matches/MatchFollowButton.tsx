import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import BellPlusIcon from '@hugeicons/core-free-icons/BellPlusIcon';
import BellRingIcon from '@hugeicons/core-free-icons/BellRingIcon';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import { useGameResource } from '@/features/games/use-game-resource';
import { predictionError } from '@/features/predictions/api';
import { spectatorsApi } from '@/features/spectators/api';
import { useTranslation } from '@/i18n';
import { useApiAvailable } from '@/lib/api-availability';

export function MatchFollowButton({
  tournamentId,
  matchId,
}: {
  tournamentId: string;
  matchId: string;
}) {
  const { t } = useTranslation();
  const { token } = useAuth();
  const online = useApiAvailable();
  const load = useCallback(
    (accessToken: string) =>
      spectatorsApi(accessToken).followsMatch(tournamentId, matchId),
    [tournamentId, matchId],
  );
  const {
    data: following,
    loading,
    error,
    reload,
    setData,
  } = useGameResource(load, predictionError);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');

  async function toggle() {
    if (!token || !online || pending.current || following === null) return;
    pending.current = true;
    setSaving(true);
    setFailure('');
    try {
      await spectatorsApi(token).setMatchFollow(
        tournamentId,
        matchId,
        !following,
      );
      setData(!following);
    } catch (caught) {
      setFailure(predictionError(caught));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  if (loading)
    return (
      <ActivityIndicator
        accessibilityLabel={t('common.loading')}
        color="white"
      />
    );
  const label = following ? 'spectators.following' : 'spectators.follow';
  return (
    <View className="shrink items-end gap-1">
      <Button
        variant="ghost"
        size="sm"
        accessibilityState={{ selected: !!following, busy: saving }}
        accessibilityHint={following ? t('spectators.unfollow') : undefined}
        className={
          following
            ? 'rounded-full bg-white active:bg-violet-100'
            : 'rounded-full border border-white/40 bg-violet-950/50 active:bg-violet-950'
        }
        disabled={!online || saving}
        onPress={() => (error ? void reload() : void toggle())}
      >
        <Icon
          icon={following ? BellRingIcon : BellPlusIcon}
          tone={following ? 'primary' : 'primary-foreground'}
          size={17}
        />
        <Text
          className={
            following
              ? 'text-xs font-bold text-violet-900'
              : 'text-xs font-bold text-white'
          }
        >
          {t(error ? 'common.retry' : label)}
        </Text>
      </Button>
      {failure || error ? (
        <Text accessibilityRole="alert" className="text-xs text-white">
          {t(failure || error)}
        </Text>
      ) : null}
    </View>
  );
}
