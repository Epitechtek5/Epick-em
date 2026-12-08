import type { AgendaParticipant } from '@/features/agenda/api';

export type PredictionParticipant = Pick<
  AgendaParticipant,
  'participant_id' | 'name'
> &
  Partial<Pick<AgendaParticipant, 'team_id' | 'image_url'>>;
