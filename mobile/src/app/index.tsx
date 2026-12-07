import { SessionRecovery } from '@/components/session-recovery';
import { useTranslation } from '@/i18n';
import { Redirect } from 'expo-router';
import { ActivityIndicator } from 'react-native';
import { useAuth } from '@/features/auth/session';
import { useInvitationReturn } from '@/features/invitations/navigation';
export default function IndexScreen() {
  const { target } = useInvitationReturn();
  const { t } = useTranslation();
  const { user, initializing, restoreError } = useAuth();
  if (initializing)
    return <ActivityIndicator accessibilityLabel={t('common.restoring')} />;
  if (restoreError) return <SessionRecovery />;
  return (
    <Redirect
      href={user ? (target ?? '/(authenticated)/(tabs)/home') : '/login'}
    />
  );
}
