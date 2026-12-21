import { pickImage } from '@/features/pictures/file';
import { type ReactNode, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, View } from 'react-native';
import Delete02Icon from '@hugeicons/core-free-icons/Delete02Icon';
import Image01Icon from '@hugeicons/core-free-icons/Image01Icon';
import Upload04Icon from '@hugeicons/core-free-icons/Upload04Icon';
import Tick02Icon from '@hugeicons/core-free-icons/Tick02Icon';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { FormMessage } from '@/components/ui/feedback';
import { Text } from '@/components/ui/text';
import { useTranslation } from '@/i18n';
import {
  listPictures,
  observePictures,
  picturePath,
  resolvePicture,
  type PictureChoice,
  type PictureKind,
  type PicturePreset,
} from '@/features/pictures/api';

export function usePicture(
  source?: string | null,
  publicView = false,
  record?: object,
) {
  const path = source?.startsWith('/pictures/') ? source : undefined;
  const [current, setCurrent] = useState<{
    path: string;
    publicView: boolean;
    uri?: string;
  }>();
  useEffect(() => {
    if (!path) return;
    let revision = 0;
    function load(key: string) {
      if (key !== path) return;
      const index = ++revision;
      void resolvePicture(key, publicView)
        .catch(() => undefined)
        .then((uri) => {
          if (index === revision) setCurrent({ path: key, publicView, uri });
        });
    }
    load(path);
    const stop = observePictures(load);
    return () => {
      revision++;
      stop();
    };
    // A reloaded record can point to new bytes at the same path.
  }, [path, publicView, record]);
  if (!path) return source;
  return current?.path === path && current.publicView === publicView
    ? current.uri
    : undefined;
}

interface PictureProps {
  kind: PictureKind;
  id: string;
  size: number;
  radius?: number;
  fallback: ReactNode;
  publicView?: boolean;
  record?: object;
}
export function Picture({
  kind,
  id,
  size,
  radius = 12,
  fallback,
  publicView,
  record,
}: PictureProps) {
  const uri = usePicture(picturePath(kind, id), publicView, record);
  const [failed, setFailed] = useState<string>();
  if (!uri || uri === failed) return <>{fallback}</>;
  return (
    <Image
      source={{ uri }}
      style={{ width: size, height: size, borderRadius: radius }}
      onError={() => setFailed(uri)}
    />
  );
}

interface PickerProps {
  kind: PictureKind;
  id?: string;
  existing?: string | null;
  value?: PictureChoice;
  onChange: (value: PictureChoice | undefined) => void;
  disabled?: boolean;
  removable?: boolean;
  embedded?: boolean;
}
export function PicturePicker({
  kind,
  id,
  existing,
  value,
  onChange,
  disabled = false,
  removable = true,
  embedded = false,
}: PickerProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [presets, setPresets] = useState<PicturePreset[]>();
  const current = usePicture(
    existing === undefined && id ? picturePath(kind, id) : existing,
  );
  const uri = value === undefined ? current : value?.data_url;
  const busy = loading || disabled;
  const radius = kind === 'users' ? 36 : 14;
  async function choose(gallery: boolean) {
    setError('');
    setLoading(true);
    try {
      if (gallery) setPresets(presets ? undefined : await listPictures());
      else {
        const image = await pickImage();
        if (image) {
          onChange(image);
          setPresets(undefined);
        }
      }
    } catch (caught) {
      const key = caught instanceof Error ? caught.message : '';
      setError(
        ['pictures.tooLarge', 'pictures.format'].includes(key)
          ? key
          : 'pictures.loadFailed',
      );
    } finally {
      setLoading(false);
    }
  }
  return (
    <View
      className={
        embedded
          ? 'gap-2'
          : 'gap-3 rounded-2xl border border-border bg-card p-3'
      }
    >
      {embedded ? (
        loading ? (
          <ActivityIndicator />
        ) : null
      ) : (
        <View className="flex-row items-center gap-3">
          {uri ? (
            <Image
              source={{ uri }}
              style={{ width: 64, height: 64, borderRadius: radius }}
              accessibilityLabel={t('pictures.preview')}
            />
          ) : (
            <View
              className="h-16 w-16 items-center justify-center bg-primary/10"
              style={{ borderRadius: radius }}
            >
              <Icon icon={Image01Icon} tone="primary" size={28} />
            </View>
          )}
          <View className="flex-1 gap-1">
            <Text className="font-semibold">{t('pictures.' + kind)}</Text>
            <Text className="text-xs text-muted-foreground">
              {t('pictures.hint')}
            </Text>
          </View>
          {loading ? (
            <ActivityIndicator />
          ) : removable && (uri || (existing && value === undefined)) ? (
            <Button
              variant="ghost"
              size="icon"
              disabled={busy}
              accessibilityLabel={t('pictures.remove')}
              onPress={() => {
                setError('');
                onChange(existing || current ? null : undefined);
              }}
            >
              <Icon icon={Delete02Icon} tone="destructive" />
            </Button>
          ) : null}
        </View>
      )}
      <View className="flex-row flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          className="flex-1 px-2"
          disabled={busy}
          onPress={() => void choose(false)}
          accessibilityLabel={t('pictures.upload')}
        >
          <Icon icon={Upload04Icon} size={17} tone="primary" />
          <Text>{t('pictures.upload')}</Text>
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="flex-1 px-2"
          disabled={busy}
          onPress={() => void choose(true)}
          accessibilityState={{ expanded: !!presets }}
          accessibilityLabel={t('pictures.gallery')}
        >
          <Icon icon={Image01Icon} size={17} tone="primary" />
          <Text>{t('pictures.gallery')}</Text>
        </Button>
      </View>
      {presets ? (
        <View className="flex-row flex-wrap">
          {presets.map((preset) => {
            const selected = preset.id === value?.preset;
            return (
              <Pressable
                key={preset.id}
                className="aspect-square w-1/4 p-1"
                accessibilityRole="button"
                disabled={busy}
                accessibilityLabel={t('pictures.preset', { id: preset.id })}
                accessibilityState={{ selected }}
                onPress={() => {
                  onChange({ preset: preset.id, data_url: preset.data_url });
                }}
              >
                <Image
                  source={{ uri: preset.data_url }}
                  className="h-full w-full rounded-xl"
                />
                {selected ? (
                  <View className="absolute bottom-1 right-1 rounded-full border-2 border-background bg-primary p-1">
                    <Icon
                      icon={Tick02Icon}
                      tone="primary-foreground"
                      size={15}
                    />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {error ? <FormMessage>{t(error)}</FormMessage> : null}
    </View>
  );
}
