import { usePicture } from '@/components/pictures/Picture';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { HugeiconsIcon } from '@hugeicons/react-native';
import AudioWave01Icon from '@hugeicons/core-free-icons/AudioWave01Icon';
import FireIcon from '@hugeicons/core-free-icons/FireIcon';
import Orbit01Icon from '@hugeicons/core-free-icons/Orbit01Icon';
import SnowflakeIcon from '@hugeicons/core-free-icons/SnowflakeIcon';
import Sun03Icon from '@hugeicons/core-free-icons/Sun03Icon';
import ZapIcon from '@hugeicons/core-free-icons/ZapIcon';
import type { AgendaParticipant } from '@/features/agenda/api';

const emblems = [
  { icon: Orbit01Icon, background: '#162b47', ink: '#a9dcff' },
  { icon: FireIcon, background: '#451b28', ink: '#ffafa2' },
  { icon: ZapIcon, background: '#243512', ink: '#c5ec8e' },
  { icon: AudioWave01Icon, background: '#342044', ink: '#e5b3fe' },
  { icon: Sun03Icon, background: '#433316', ink: '#ffd18a' },
  { icon: SnowflakeIcon, background: '#173438', ink: '#9ce6ea' },
];

function emblemFor(id: string) {
  let index = 0;
  for (const char of id) {
    index = (index * 31 + char.charCodeAt(0)) % emblems.length;
  }
  return emblems[index];
}

function remoteImage(uri?: string | null) {
  if (!uri || !/^https?:\/\//i.test(uri) || /\s/.test(uri)) return undefined;
  try {
    const url = new URL(uri);
    return url.hostname && !url.username && !url.password ? uri : undefined;
  } catch {
    return undefined;
  }
}

type ParticipantIdentity = Pick<AgendaParticipant, 'participant_id' | 'name'> &
  Partial<Pick<AgendaParticipant, 'team_id' | 'image_url'>> & {
    user_id?: string | null;
  };

export function ParticipantEmblem({
  participant,
  fallbackKey,
  size = 'compact',
}: {
  participant: ParticipantIdentity;
  fallbackKey?: string;
  size?: 'compact' | 'choice' | 'hero';
}) {
  const [failedUri, setFailedUri] = useState<string>();
  const emblem = emblemFor(
    fallbackKey ?? participant.team_id ?? participant.participant_id,
  );
  const source =
    participant.image_url !== undefined
      ? participant.image_url
      : participant.user_id
        ? '/pictures/users/' + participant.user_id
        : participant.team_id
          ? '/pictures/tournament-teams/' + participant.team_id
          : undefined;
  const image = usePicture(source);
  const uri = source?.startsWith('/pictures/') ? image : remoteImage(image);
  const hero = size === 'hero';
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.frame,
        styles[size],
        { backgroundColor: emblem.background, borderColor: emblem.ink + '80' },
      ]}
    >
      {uri && uri !== failedUri ? (
        <Image
          key={uri}
          source={{ uri }}
          resizeMode={participant.team_id ? 'contain' : 'cover'}
          style={styles.picture}
          onError={() => setFailedUri(uri)}
        />
      ) : (
        <View style={styles.upright}>
          <HugeiconsIcon
            icon={emblem.icon}
            size={hero ? 33 : 15}
            color={emblem.ink}
            strokeWidth={hero ? 2.5 : 2.2}
            accessible={false}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    overflow: 'hidden',
    flexShrink: 0,
    transform: [{ rotate: '-4deg' }],
  },
  hero: {
    width: 52,
    height: 54,
    borderRadius: 15,
    borderBottomLeftRadius: 19,
    borderBottomRightRadius: 19,
  },
  choice: {
    width: 31,
    height: 32,
    borderRadius: 9,
    borderBottomLeftRadius: 11,
    borderBottomRightRadius: 11,
  },
  compact: {
    width: 23,
    height: 24,
    borderRadius: 7,
    borderBottomLeftRadius: 9,
    borderBottomRightRadius: 9,
  },
  upright: { transform: [{ rotate: '4deg' }] },
  picture: { width: '100%', height: '100%', transform: [{ rotate: '4deg' }] },
});
