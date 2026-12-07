WITH memberships AS (
    SELECT p.id, p.tournament_id,
           (p.user_id = $1 OR p.user_id IS NULL) AS plays
    FROM tournament_participant p
    WHERE p.user_id = $1 OR EXISTS (
        SELECT 1 FROM tournament_team_member tm
        WHERE tm.tournament_team_id = p.tournament_team_id AND tm.user_id = $1
    )
), visible AS (
    SELECT t.id, t.name, t.status, t.game_id, g.name AS game_name,
           EXISTS (SELECT 1 FROM external_sources x WHERE x.tournament_id = t.id) AS imported
    FROM tournaments t
    JOIN games g ON g.id = t.game_id
    JOIN users u ON u.id = $1
    WHERE ($2::uuid IS NULL OR t.id = $2) AND ($3::uuid IS NULL OR t.game_id = $3)
      AND (u.role = 'admin' OR t.owner_id = u.id
        OR EXISTS (SELECT 1 FROM tournament_role r WHERE r.tournament_id = t.id AND r.user_id = u.id)
        OR (NOT t.is_template AND (t.visibility = 'public' OR u.role = 'watcher'
          OR EXISTS (SELECT 1 FROM tournament_invitation i WHERE i.tournament_id = t.id AND i.user_id = u.id)
          OR EXISTS (SELECT 1 FROM memberships p WHERE p.tournament_id = t.id))))
)
