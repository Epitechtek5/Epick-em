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
# Avec WEB_PORT, sert aussi le web sur ce port et garde tout en place après le scénario, jusqu'à
# ce que l'opérateur quitte (voir demo-web.sh, la démonstration du jury).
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
web_port="${WEB_PORT:-}"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
results="$root/loadtest/results"
# Comptes rendus d'une démonstration : hors du dépôt (pseudos de vrais joueurs start.gg).
[ -z "$web_port" ] || results="$root/.demo"
report="$results/simulator-$stamp.md"
json_dir="$(mktemp -d)"
web_dir="$(mktemp -d)"
pids=()

for tool in docker cargo curl ${web_port:+node npm}; do
  command -v "$tool" >/dev/null || { echo "$tool est introuvable dans le PATH." >&2; exit 1; }
done

cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  docker rm -f -v "$name-pg" "$name-redis" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
  rm -rf "$json_dir" "$web_dir"
  rm -f "$results/.api-public.log" "$results/.api-internal.log" "$results/.web.log"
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
vite="$root/web/node_modules/vite/bin/vite.js"
if [ -n "$web_port" ]; then
  echo "› Web (compilé)"
  [ -f "$vite" ] || npm --prefix "$root/web" ci --no-audit --no-fund
  node "$vite" build "$root/web" --config "$root/web/vite.config.ts" --outDir "$web_dir" \
    --emptyOutDir --logLevel warn
fi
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

# links <texte> : écran en direct de chaque tournoi public dont le nom contient <texte>.
links() {
  curl -fs "http://127.0.0.1:$api_port/public/tournaments?limit=100" | node -e '
    const [web, text] = process.argv.slice(1)
    for (const t of JSON.parse(require("fs").readFileSync(0, "utf8")))
      if (t.name.includes(text)) console.log(`  ${t.name} : ${web}/live?tournament=${t.id}`)
  ' "http://127.0.0.1:$web_port" "$1"
}

if [ -n "$web_port" ]; then
  (cd "$root/web" && VITE_DEV_API_TARGET="http://127.0.0.1:$api_port" \
    exec node "$vite" preview --outDir "$web_dir" --host 127.0.0.1 --port "$web_port" --strictPort) \
    >"$results/.web.log" 2>&1 &
  web_pid=$!
  pids+=("$web_pid")
  until curl -fs "http://127.0.0.1:$web_port/" >/dev/null; do
    kill -0 "$web_pid" 2>/dev/null || { cat "$results/.web.log"; exit 1; }
    sleep 0.5
  done
  echo "› Web prêt : http://127.0.0.1:$web_port"
fi

# simulate <compte rendu> <options du simulateur…>
simulate() {
  local report="$1" status=0
  shift
  echo "› simulator $*"
  "$root/backend/target/release/simulator" --target "http://127.0.0.1:$api_port" \
    --database-url "$database" --json-dir "$json_dir" --report "$report" "$@" || status=$?
  echo "› Compte rendu : $report (code : $status)"
  return "$status"
}

status=0
simulate "$report" "$@" || status=$?
[ -n "$web_port" ] || exit "$status"

echo "› Écrans à ouvrir"
links "" || true

# Démonstration : tout reste en place jusqu'à « q » (ou la fin de l'entrée standard).
loads=0
while printf '\n[c] charge projetée   [q] tout supprimer et quitter : ' && read -r choice; do
  case "$choice" in
    c)
      loads=$((loads + 1))
      # La charge ne dure que quelques secondes : annoncer son écran dès que le tournoi existe.
      (for _ in $(seq 300); do
        found="$(links "Charge charge$loads" 2>/dev/null || true)"
        [ -z "$found" ] || { printf '› Écran à projeter\n%s\n' "$found"; break; }
        sleep 0.2
      done) &
      pids+=($!)
      simulate "${report%.md}-charge$loads.md" --scenario load --seed "${LOAD_SEED:-42}" \
        --tag "charge$loads" --spectators "${LOAD_SPECTATORS:-2000}" || status=$?
      ;;
    q) break ;;
  esac
done
exit "$status"
