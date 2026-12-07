#!/usr/bin/env bash
# Simulateur (ADR-004) dans un environnement isolé et jetable :
#   PostgreSQL + Redis dans des conteneurs dédiés, migrations Liquibase, api-public et
#   api-internal compilés en release et lancés sur l'hôte (la source jsonfile lit un répertoire
#   temporaire), puis `simulator` avec les arguments donnés.
# Tout ce qui est créé (conteneurs, réseau, volumes, processus, répertoire) est supprimé à la
# sortie ; le compte rendu Markdown est écrit dans `loadtest/results/`.
#
#   loadtest/simulate-local.sh --scenario demo --seed 42 --speed x60
#   loadtest/simulate-local.sh --scenario quick --seed 42 --speed realtime
#   loadtest/simulate-local.sh --scenario load --seed 42 --spectators 2000 --concurrency 64
#   STARTGG_TOKEN=… loadtest/simulate-local.sh --scenario demo --seed 42 \
#     --startgg https://www.start.gg/tournament/<slug> --startgg https://www.start.gg/tournament/<autre>
#
# Ne vise jamais un environnement partagé ni la production : l'API simulée est celle qu'il lance.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
name="epk-sim"
pg_port="${PG_PORT:-55434}"
redis_port="${REDIS_PORT:-56381}"
api_port="${API_PORT:-18082}"
internal_port="${INTERNAL_PORT:-18083}"
pg_image="postgres:17-alpine"
redis_image="${REDIS_IMAGE:-redis:8.4.0-bookworm}"
# Plus court délai accepté par api-internal : la propagation mesurée l'inclut.
resolve_every="${RESOLVE_INTERVAL_SECS:-5}"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
results="$root/loadtest/results"
report="$results/simulator-$stamp.md"
json_dir="$(mktemp -d)"
pids=()

cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  docker rm -f -v "$name-pg" "$name-redis" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
  rm -rf "$json_dir"
  rm -f "$results/.api-public.log" "$results/.api-internal.log"
}
trap cleanup EXIT

echo "› Conteneurs PostgreSQL et Redis"
docker network create "$name" >/dev/null
docker run -d --name "$name-pg" --network "$name" -p "127.0.0.1:$pg_port:5432" \
  -e POSTGRES_USER=epk -e POSTGRES_PASSWORD=epk -e POSTGRES_DB=epk "$pg_image" >/dev/null
docker run -d --name "$name-redis" --network "$name" -p "127.0.0.1:$redis_port:6379" "$redis_image" >/dev/null
until docker exec "$name-pg" pg_isready -U epk -d epk >/dev/null 2>&1; do sleep 1; done
sleep 2

echo "› Migrations"
docker run --rm --network "$name" -v "$root/db/changelog:/liquibase/changelog:ro,z" liquibase/liquibase:4.31 \
  --changelog-file=changelog/db.changelog-master.yaml --url="jdbc:postgresql://$name-pg:5432/epk" \
  --username=epk --password=epk update >/dev/null

echo "› api-public, api-internal et simulator (release)"
cargo build -q --release --manifest-path "$root/backend/Cargo.toml" \
  -p api-public -p api-internal -p simulator
mkdir -p "$results"
database="postgres://epk:epk@127.0.0.1:$pg_port/epk"
export DATABASE_URL="$database" REDIS_URL="redis://127.0.0.1:$redis_port" \
  JWT_SECRET="simulator-secret-simulator-secret-0123" EXTERNAL_JSON_DIR="$json_dir"
API_PUBLIC_PORT="$api_port" "$root/backend/target/release/api-public" \
  >"$results/.api-public.log" 2>&1 &
pids+=($!)
API_INTERNAL_PORT="$internal_port" RESOLVE_INTERVAL_SECS="$resolve_every" \
  "$root/backend/target/release/api-internal" >"$results/.api-internal.log" 2>&1 &
pids+=($!)
until curl -fs "http://127.0.0.1:$api_port/health" >/dev/null; do
  kill -0 "${pids[0]}" 2>/dev/null || { cat "$results/.api-public.log"; exit 1; }
  sleep 0.5
done

echo "› simulator $*"
status=0
"$root/backend/target/release/simulator" --target "http://127.0.0.1:$api_port" \
  --database-url "$database" --json-dir "$json_dir" --report "$report" "$@" || status=$?
echo "› Compte rendu : $report (code : $status)"
exit "$status"
