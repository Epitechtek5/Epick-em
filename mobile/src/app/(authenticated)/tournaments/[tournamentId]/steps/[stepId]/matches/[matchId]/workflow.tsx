import { useLocalSearchParams } from 'expo-router';
import Screen from '@/screens/matches/MatchWorkflowScreen';
import { withTournamentSource } from '@/components/tournaments/TournamentSourceBoundary';

function WorkflowRoute() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  return <Screen section={section} />;
}
export default withTournamentSource(WorkflowRoute, true);
