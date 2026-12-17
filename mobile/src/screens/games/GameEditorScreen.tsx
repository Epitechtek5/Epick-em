import { changedGallery, saveGallery } from '@/features/games/pictures';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { GameAdminGuard } from '@/components/games/game-admin-guard';
import { GameForm } from '@/components/games/game-form';
import { ScreenState, FormMessage } from '@/components/ui/feedback';
import { useAuth } from '@/features/auth/session';
import { createGame, getGame, updateGame } from '@/features/games/api';
import { useGameResource } from '@/features/games/use-game-resource';
import { changedGameFields } from '@/features/games/validation';
import type { GameValues, Game } from '@/features/games/types';
import { ApiError } from '@/lib/api';
import { useTranslation } from '@/i18n';

const EMPTY_GAME: Omit<Game, 'id'> = { name: '', description: '', images: [] };

function Editor({ initial, id }: { initial: Omit<Game, 'id'>; id?: string }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { token, user, refreshUser } = useAuth();
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState<{ id: string; values: GameValues }>();
  const [snapshots] = useState(() => new Map<string, string>());
  async function save(values: GameValues) {
    if (!token || user?.role !== 'admin')
      throw new ApiError(403, 'Administrator required');
    setMessage('');
    const changes = changedGameFields(saved?.values ?? initial, values);
    const galleryChanged = changedGallery(initial.images, values.images);
    if (id && !Object.keys(changes).length && !galleryChanged && !saved) {
      setMessage('form.noChanges');
      return;
    }
    try {
      let gameId = saved?.id ?? id;
      if (!gameId)
        gameId = (
          await createGame(token, {
            name: values.name,
            description: values.description,
          })
        ).id;
      else if (Object.keys(changes).length)
        await updateGame(token, gameId, changes);
      if (galleryChanged) {
        try {
          await saveGallery(
            token,
            gameId,
            initial.images,
            values.images,
            snapshots,
          );
        } catch {
          setSaved({ id: gameId, values });
          setMessage('pictures.saveFailed');
          return;
        }
      }
      router.replace({
        pathname: '/(authenticated)/games/[id]',
        params: { id: gameId },
      });
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403)
        void refreshUser().catch(() => undefined);
      throw caught;
    }
  }
  return (
    <KeyboardAvoidingView
      className="flex-1 bg-background"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={100}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 py-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
      >
        {message ? <FormMessage>{t(message)}</FormMessage> : null}
        <GameForm initial={initial} onSave={save} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function EditGame() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const load = useCallback((token: string) => getGame(token, id), [id]);
  const { data, loading, error, reload } = useGameResource(load);
  if (loading || error || !data)
    return (
      <ScreenState
        loading={loading}
        error={Boolean(error)}
        message={t(error || 'games.loadingDetails')}
        onRetry={error ? () => void reload() : undefined}
      />
    );
  return <Editor key={data.id} initial={data} id={data.id} />;
}

export function CreateGameScreen() {
  return (
    <GameAdminGuard>
      <Editor initial={EMPTY_GAME} />
    </GameAdminGuard>
  );
}

export function EditGameScreen() {
  return (
    <GameAdminGuard>
      <EditGame />
    </GameAdminGuard>
  );
}
