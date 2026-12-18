#!/usr/bin/env bash
# Deploy one commit of the main branch, or roll back to the previous release.
#
#   deploy.sh <commit>     build releases/<commit>, migrate the database, switch, restart, check
#   deploy.sh --rollback   switch back to the release before the current one
#
# Layout under POLIGON_HOME (see docs/v3/DEPLOY.md):
#   repo.git/          bare clone, fetched on every deploy
#   releases/<sha>/    one directory per deployed commit
#   current            symlink to the live release
#   shared/.env        server configuration, linked into every release
#   shared/storage/    uploaded files and PDFs (STORAGE_DIR)
#   deploy.env         optional overrides for the variables below
#   bin/               this script and ssh-entry.sh, refreshed after each successful deploy
set -Eeuo pipefail

POLIGON_HOME=${POLIGON_HOME:-$(cd "$(dirname "$0")/.." && pwd)}
# shellcheck source=/dev/null
[[ -f "$POLIGON_HOME/deploy.env" ]] && source "$POLIGON_HOME/deploy.env"

REPO_URL=${REPO_URL:-https://github.com/thedanielbatinicproject/poligon.git}
DEPLOY_BRANCH=${DEPLOY_BRANCH:-main}
SERVICE_NAME=${SERVICE_NAME:-poligon}
RESTART_CMD=${RESTART_CMD:-sudo -n systemctl restart $SERVICE_NAME}
HEALTH_URL=${HEALTH_URL:-http://127.0.0.1:5000/api/health}
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-60}
KEEP_RELEASES=${KEEP_RELEASES:-5}

RELEASES="$POLIGON_HOME/releases"
CURRENT="$POLIGON_HOME/current"
SHARED="$POLIGON_HOME/shared"
REPO="$POLIGON_HOME/repo.git"

mkdir -p "$RELEASES" "$POLIGON_HOME/bin"
exec > >(tee -a "$POLIGON_HOME/deploy.log") 2>&1
log() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }
fail() { log "GREŠKA: $*"; exit 1; }

exec 9>"$POLIGON_HOME/deploy.lock"
flock -n 9 || fail "drugi deploy je u tijeku"

[[ -f "$SHARED/.env" ]] || fail "nema $SHARED/.env"

# Node installed just for this user (see docs/v3/DEPLOY.md) wins over the system one.
if [[ -x "$POLIGON_HOME/.node/bin/node" ]]; then PATH="$POLIGON_HOME/.node/bin:$PATH"; fi
if command -v pnpm >/dev/null; then PNPM=(pnpm); else PNPM=(corepack pnpm); fi
export CI=true NODE_ENV=production COREPACK_ENABLE_DOWNLOAD_PROMPT=0

current_sha() {
  if [[ -L "$CURRENT" ]]; then basename "$(readlink "$CURRENT")"; fi
}

# Finished releases, newest first. Names are commit hashes, so ls output is safe to parse.
releases_newest_first() {
  # shellcheck disable=SC2012
  ls -1t "$RELEASES" | { grep -E '^[0-9a-f]{40}$' || true; }
}

switch_to() {
  ln -sfn "releases/$1" "$POLIGON_HOME/current.tmp"
  mv -Tf "$POLIGON_HOME/current.tmp" "$CURRENT"
}

# Restart and wait until the health check reports this exact revision.
restart_and_check() {
  local sha=$1 waited=0
  log "restart: $RESTART_CMD"
  # fd 9 holds the deploy lock; a process started here must not keep it.
  eval "$RESTART_CMD" 9>&-
  while (( waited < HEALTH_TIMEOUT )); do
    if curl -fsS --max-time 3 "$HEALTH_URL" 2>/dev/null | grep -q "\"revision\":\"$sha\""; then
      log "health check u redu ($sha)"
      return 0
    fi
    sleep 2
    waited=$((waited + 2))
  done
  return 1
}

if [[ "${1:-}" == "--rollback" ]]; then
  now=$(current_sha)
  # Newest finished release that is not the current one.
  prev=$(releases_newest_first | { grep -vx "${now:-none}" || true; } | head -n1)
  [[ -n "$prev" ]] || fail "nema prethodne verzije"
  log "povratak: $now -> $prev"
  switch_to "$prev"
  touch "$RELEASES/$prev"
  restart_and_check "$prev" || fail "ni prethodna verzija ne prolazi health check"
  log "povratak gotov (migracije baze se NE vraćaju)"
  exit 0
fi

REQUESTED=${1:-}
[[ -n "$REQUESTED" ]] || fail "upotreba: deploy.sh <commit> | --rollback"

# --- fetch and resolve the commit; only commits on the deploy branch are accepted
if [[ ! -d "$REPO" ]]; then
  log "kloniram $REPO_URL"
  git clone --bare --quiet "$REPO_URL" "$REPO"
fi
git -C "$REPO" fetch --quiet --prune origin "+refs/heads/$DEPLOY_BRANCH:refs/heads/$DEPLOY_BRANCH"
SHA=$(git -C "$REPO" rev-parse --verify --quiet "$REQUESTED^{commit}") || fail "nepoznat commit $REQUESTED"
git -C "$REPO" merge-base --is-ancestor "$SHA" "refs/heads/$DEPLOY_BRANCH" ||
  fail "$SHA nije na grani $DEPLOY_BRANCH"

PREVIOUS=$(current_sha)
if [[ "$SHA" == "$PREVIOUS" ]]; then
  log "$SHA je već aktivan"
  exit 0
fi

# --- build in a temporary directory; a release directory only exists once it is complete
TARGET="$RELEASES/$SHA"
if [[ ! -d "$TARGET" ]]; then
  BUILD="$RELEASES/.build-$SHA"
  rm -rf "$BUILD"
  mkdir -p "$BUILD"
  trap 'rm -rf "$BUILD"' EXIT
  log "build $SHA"
  git -C "$REPO" archive "$SHA" | tar -x -C "$BUILD"
  echo "$SHA" >"$BUILD/REVISION"
  ln -s "$SHARED/.env" "$BUILD/apps/server/.env"
  (cd "$BUILD" && "${PNPM[@]}" install --frozen-lockfile && "${PNPM[@]}" build)
  mv "$BUILD" "$TARGET"
  trap - EXIT
else
  log "$SHA je već izgrađen"
fi

# --- database migrations (forward only: write them so the previous release still runs)
log "migracije baze"
(cd "$TARGET/apps/server" && node --env-file=.env dist/db/migrate.js)

# --- switch, restart, check; on failure go back to the previous release
log "prebacujem na $SHA (prije: ${PREVIOUS:-ništa})"
switch_to "$SHA"
touch "$TARGET"
if ! restart_and_check "$SHA"; then
  log "health check nije prošao za $SHA"
  if [[ -n "$PREVIOUS" && -d "$RELEASES/$PREVIOUS" ]]; then
    switch_to "$PREVIOUS"
    restart_and_check "$PREVIOUS" || log "UPOZORENJE: ni $PREVIOUS ne prolazi health check"
    # Only releases that once passed stay, so --rollback never picks a broken one.
    rm -rf -- "$TARGET"
    fail "deploy $SHA nije uspio, vraćeno na $PREVIOUS"
  fi
  fail "deploy $SHA nije uspio, nema prethodne verzije"
fi

# --- keep the newest releases; refresh the scripts in bin/ for the next deploy
install -m 755 "$TARGET/deploy/deploy.sh" "$TARGET/deploy/ssh-entry.sh" "$POLIGON_HOME/bin/"
releases_newest_first | tail -n +"$((KEEP_RELEASES + 1))" |
  { grep -vx -e "$SHA" -e "${PREVIOUS:-none}" || true; } |
  while read -r old; do rm -rf -- "${RELEASES:?}/$old"; done
log "deploy $SHA gotov"
