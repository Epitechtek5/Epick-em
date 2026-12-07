import { Stack } from 'expo-router';
import TeamsScreen from '@/screens/teams/TeamsScreen';
import { useGuideCopy } from '@/features/guide/content';
export default function MyTeams() {
  const copy = useGuideCopy();
  return (
    <>
      <Stack.Screen options={{ title: copy.teams }} />
      <TeamsScreen mine />
    </>
  );
}
