#!/usr/bin/env bash
# Démonstration web des cinq tournois (docs/demonstration-web.md) : environnement isolé de
# simulate-local.sh, avec le web, gardé en place jusqu'à ce que l'opérateur quitte.
#
#   loadtest/demo-web.sh                # graine 42, vitesse x60
#   SPEED=x8 loadtest/demo-web.sh       # plus lent : 15 s de pronostics par ronde
#
# STARTGG_TOKEN vient de l'environnement, sinon du fichier .env (`STARTGG_TOKEN=` pour s'en
# passer). La ligue fictive hors ligne du simulateur est toujours jouée, en plus des cinq
# tournois ; sans jeton, elle est le seul import.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
export WEB_PORT="${WEB_PORT:-3100}"

if [ -z "${STARTGG_TOKEN+x}" ] && [ -f "$root/.env" ]; then
  STARTGG_TOKEN="$(sed -n 's/^STARTGG_TOKEN=//p' "$root/.env" | tail -n 1 | tr -d "\"'\r")"
fi
sources=()
if [ -n "${STARTGG_TOKEN:-}" ]; then
  export STARTGG_TOKEN
  sources=(
    --startgg "${STARTGG_A:-https://www.start.gg/tournament/pixel-smash-346#1714660}"
    --startgg "${STARTGG_B:-https://www.start.gg/tournament/sunday-knight-battle-1#1702783}"
  )
else
  echo "STARTGG_TOKEN absent : pas de tournoi start.gg, seulement la ligue fictive hors ligne." >&2
fi

exec "$root/loadtest/simulate-local.sh" --scenario demo --seed "${SEED:-42}" \
  --speed "${SPEED:-x60}" --tag demo "${sources[@]}" "$@"
