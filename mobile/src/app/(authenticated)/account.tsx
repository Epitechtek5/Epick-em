import { Stack } from 'expo-router';
import ProfileScreen from '@/screens/account/ProfileScreen';
import { useGuideCopy } from '@/features/guide/content';
export default function Account() {
  const copy = useGuideCopy();
  return (
    <>
      <Stack.Screen options={{ title: copy.account }} />
      <ProfileScreen />
    </>
  );
}
