, candidates AS (
    SELECT m.id, m.step_id, m.game_id, m.status, m.round, m.number, m.best_of,
           s.position AS step_position, s.format AS step_format, s.match_type,
           t.id AS tournament_id, t.name AS tournament_name, t.game_name,
           (t.status NOT IN ('finished', 'cancelled')
               AND m.status = 'scheduled' AND NOT m.predictions_locked AND m.started_at IS NULL
               AND (m.scheduled_at IS NULL OR m.scheduled_at > statement_timestamp())
               AND EXISTS (SELECT 1 FROM match_participant p WHERE p.match_id = m.id OFFSET 1)) AS predictable,
           m.scheduled_at, m.started_at, coalesce(m.scheduled_at, m.started_at, 'infinity') AS time
    FROM match m
    JOIN step s ON s.id = m.step_id JOIN visible t ON t.id = s.tournament_id
    WHERE NOT m.archived AND NOT t.imported AND ($4::text IS NULL OR m.status = $4)
      AND ($5::text IS NULL OR ((m.scheduled_at IS NOT NULL OR m.started_at IS NOT NULL)
          AND coalesce(m.scheduled_at, m.started_at, 'infinity') >= $5::text::timestamptz))
      AND ($6::text IS NULL OR coalesce(m.scheduled_at, m.started_at, 'infinity') < $6::text::timestamptz)
      AND ($7::uuid IS NULL OR
        (coalesce(m.scheduled_at, m.started_at, 'infinity'), m.id) >
        (coalesce($8::text::timestamptz, 'infinity'), $7))
      AND (NOT $9 OR EXISTS (
          SELECT 1 FROM match_participant p JOIN memberships mine ON mine.id = p.participant_id
          WHERE p.match_id = m.id AND mine.plays))
), page AS (
    SELECT * FROM candidates WHERE NOT $10 OR predictable
    ORDER BY time NULLS LAST, id LIMIT $11
)
SELECT row_to_json(entry)::text FROM (
    SELECT p.id, p.step_id, p.game_id, p.status, p.round, p.number, p.best_of, p.predictable,
           CASE WHEN p.status = 'ongoing' THEN (SELECT max(g.number) FROM match_game g
               WHERE g.match_id = p.id AND g.status = 'ongoing') END AS current_game_number,
           p.step_position, p.step_format, p.match_type, p.tournament_id, p.tournament_name, p.game_name,
           to_char(p.scheduled_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS scheduled_at,
           to_char(p.started_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_at,
           COALESCE((
               SELECT json_agg(json_build_object(
                    'participant_id', mp.participant_id, 'name', coalesce(u.username, tt.name, tp.id::text),
                    'image_url', CASE WHEN u.id IS NOT NULL THEN u.picture_url
                                      WHEN directory.id IS NOT NULL THEN directory.picture_url
                                      ELSE tt.picture_url END,
                    'team_id', tp.tournament_team_id, 'games_won', mp.games_won, 'points', mp.points,
                    'rank', mp.rank, 'result', mp.result
               ) ORDER BY mp.slot NULLS LAST, tp.id)
               FROM match_participant mp JOIN tournament_participant tp ON tp.id = mp.participant_id
               LEFT JOIN users u ON u.id = tp.user_id LEFT JOIN tournament_teams tt ON tt.id = tp.tournament_team_id
               LEFT JOIN teams directory ON $2::uuid IS NULL AND directory.id = tt.team_id
               WHERE mp.match_id = p.id
           ), '[]') AS participants
    FROM page p ORDER BY p.time NULLS LAST, p.id
) entry
