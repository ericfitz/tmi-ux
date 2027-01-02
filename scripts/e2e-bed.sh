#!/usr/bin/env bash
# Throwaway local tmi server for the e2e tests, in plain Docker containers.
#
#   pnpm run e2e:bed up                 start the bed and seed it
#   pnpm run e2e:bed down               remove it, with its data
#   pnpm run e2e:bed run [args...]      up, `playwright test [args...]`, down
#
# It does not touch a Kubernetes dev stack or its port-forwards. Needs Docker, Go, uv, a checkout
# of the tmi repo (.local/repos.json) and a local tmi/tmi-server:vX.Y.Z image; BED_SERVER_TAG
# picks one, the default is the newest. `up` on a running bed starts again from an empty one.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
STATE="$ROOT/.local/e2e-bed"
API=http://localhost:30080
STUB=http://localhost:8079
export BED_DB_PORT=35432

die() {
  echo "e2e-bed: $*" >&2
  exit 1
}

compose() {
  docker compose --env-file "$STATE/env" -f "$ROOT/e2e/bed/compose.yml" "$@"
}

answers() {
  curl -s -o /dev/null --max-time 2 "$1"
}

tmi_repo() {
  local path
  path=$(jq -r '.tmi.path // empty' "$ROOT/.local/repos.json" 2>/dev/null) || true
  [[ -n "$path" && -d "$path/.git" ]] || die "no tmi checkout: set tmi.path in .local/repos.json"
  echo "$path"
}

down() {
  [[ -f "$STATE/env" ]] || { echo "e2e-bed: not running"; return; }
  compose down --volumes --remove-orphans --timeout 1
  if [[ -f "$STATE/started-stub" ]]; then
    make -C "$(tmi_repo)" stop-oauth-stub
  fi
  rm -rf "$STATE"
}

up() {
  local tool repo tag port
  for tool in docker go uv jq curl openssl; do
    command -v "$tool" >/dev/null || die "$tool is not installed"
  done
  docker info >/dev/null 2>&1 || die "Docker is not running"
  repo=$(tmi_repo)
  tag=${BED_SERVER_TAG:-$(docker images tmi/tmi-server --format '{{.Tag}}' |
    grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1 || true)}
  docker image inspect "tmi/tmi-server:${tag:-none}" >/dev/null 2>&1 ||
    die "no image tmi/tmi-server:${tag:-vX.Y.Z}; build it in the tmi repo or set BED_SERVER_TAG"
  git -C "$repo" rev-parse -q --verify "refs/tags/$tag" >/dev/null ||
    die "the tmi repo has no tag $tag: run git fetch --tags there"

  down
  for port in 30080 "$BED_DB_PORT"; do
    ! lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null || die "port $port is in use"
  done

  (
    umask 077
    mkdir -p "$STATE/src"
    {
      echo "BED_SERVER_TAG=$tag"
      echo "BED_DB_PASSWORD=$(openssl rand -hex 16)"
      echo "BED_REDIS_PASSWORD=$(openssl rand -hex 16)"
      echo "BED_JWT_SECRET=$(openssl rand -hex 32)"
      echo "BED_SETTINGS_KEY=$(openssl rand -hex 32)"
    } >"$STATE/env"
  )
  echo "e2e-bed: starting tmi $tag"
  compose up --detach --quiet-pull
  for _ in $(seq 60); do
    ! answers "$API" || break
    sleep 1
  done
  answers "$API" || { compose logs --tail 40 server >&2; die "the server does not answer at $API"; }

  if ! answers "$STUB"; then
    make -C "$repo" start-oauth-stub
    touch "$STATE/started-stub"
  fi

  # The seeder of the same version as the server, whatever the tmi checkout has checked out
  git -C "$repo" archive "$tag" | tar -x -C "$STATE/src"
  (cd "$STATE/src" && go build -o "$STATE/dbtool" ./cmd/dbtool)
  : >"$STATE/dbtool.yml"
  # test-admin signs in first, which makes it the administrator (e2e/README.md). The seeder signs
  # in before it makes test-admin a reviewer, which the threat model needs: users go first.
  jq 'del(.teams, .projects, .threat_models, .surveys, .survey_responses)' \
    "$ROOT/e2e/seed/seed-spec.json" >"$STATE/users.json"
  (
    set -a
    # shellcheck source=/dev/null
    source "$STATE/env"
    export TMI_JWT_SECRET="$BED_JWT_SECRET" TMI_SECRET_SETTINGS_ENCRYPTION_KEY="$BED_SETTINGS_KEY"
    export TMI_BUILD_MODE=dev TMI_LOG_DIR="$STATE/logs"
    export TMI_DATABASE_URL="postgres://tmi:$BED_DB_PASSWORD@localhost:$BED_DB_PORT/tmi?sslmode=disable"
    cd "$STATE"
    for spec in users.json "$ROOT/e2e/seed/seed-spec.json"; do
      ./dbtool -t --config=dbtool.yml --input-file="$spec" \
        --user=test-admin --provider=tmi --server="$API"
    done
  ) >"$STATE/seed.log" 2>&1 || { tail -30 "$STATE/seed.log" >&2; die "seeding failed"; }
  echo "e2e-bed: tmi $tag is up and seeded at $API"
}

run() {
  trap down EXIT
  up
  cd "$ROOT"
  pnpm exec playwright test "$@"
}

command=${1:-}
[[ $# -eq 0 ]] || shift
case "$command" in
  up | down) "$command" ;;
  run) run "$@" ;;
  *) die "usage: e2e-bed.sh up | down | run [playwright arguments]" ;;
esac
