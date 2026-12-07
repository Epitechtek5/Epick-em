import type { AgendaMatch } from './api';

export function localDay(value: Date, offset = 0) {
  return new Date(
    value.getFullYear(),
    value.getMonth(),
    value.getDate() + offset,
  );
}

type AgendaSection = {
  key: string;
  label: string;
  tournaments: Map<string, AgendaMatch[]>;
};
export type AgendaRow =
  | { kind: 'section'; key: string; label: string }
  | { kind: 'competition'; key: string; match: AgendaMatch }
  | {
      kind: 'match';
      key: string;
      match: AgendaMatch;
      last: boolean;
      first: boolean;
    };

type Labels = {
  now: string;
  upcoming: string;
  today: string;
  tonight: string;
  results: string;
  cancelled: string;
};

function sectionFor(
  match: AgendaMatch,
  today: number,
  language: string,
  labels: Labels,
) {
  switch (match.status) {
    case 'ongoing':
      return { key: 'ongoing', label: labels.now };
    case 'finished':
      return { key: 'finished', label: labels.results };
    case 'cancelled':
      return { key: 'cancelled', label: labels.cancelled };
    case 'scheduled': {
      if (!match.scheduled_at)
        return { key: 'unscheduled', label: labels.upcoming };
      const start = new Date(match.scheduled_at);
      const day = localDay(start).getTime();
      if (day === today)
        return start.getHours() >= 18
          ? { key: 'tonight', label: labels.tonight }
          : { key: 'today', label: labels.today };
      return {
        key: 'day-' + day,
        label: start.toLocaleDateString(language, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        }),
      };
    }
  }
}

export function agendaRows(
  items: readonly AgendaMatch[],
  now: Date,
  language: string,
  labels: Labels,
): AgendaRow[] {
  const formatOrder = [
    'ongoing',
    'scheduled',
    'finished',
    'cancelled',
  ] as const;
  const byStatus = new Map<AgendaMatch['status'], Map<string, AgendaSection>>();
  const today = localDay(now).getTime();
  for (const match of items) {
    let sections = byStatus.get(match.status);
    if (!sections) {
      sections = new Map();
      byStatus.set(match.status, sections);
    }
    const { key, label } = sectionFor(match, today, language, labels);
    let section = sections.get(key);
    if (!section) {
      section = { key, label, tournaments: new Map() };
      sections.set(key, section);
    }
    const group = section.tournaments.get(match.tournament_id);
    if (group) group.push(match);
    else section.tournaments.set(match.tournament_id, [match]);
  }
  const rows: AgendaRow[] = [];
  let first = true;
  for (const status of formatOrder) {
    for (const section of byStatus.get(status)?.values() ?? []) {
      rows.push({
        kind: 'section',
        key: 'section:' + section.key,
        label: section.label,
      });
      for (const [id, matches] of section.tournaments) {
        rows.push({
          kind: 'competition',
          key: 'competition:' + section.key + ':' + id,
          match: matches[0],
        });
        matches.forEach((match, index) => {
          rows.push({
            kind: 'match',
            key: 'match:' + match.id,
            match,
            first,
            last: index === matches.length - 1,
          });
          first = false;
        });
      }
    }
  }
  return rows;
}
