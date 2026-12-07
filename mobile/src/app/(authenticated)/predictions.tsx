import { Redirect } from 'expo-router';
export default function PredictionsRedirect() {
  return <Redirect href="/(authenticated)/(tabs)/picks" />;
}
