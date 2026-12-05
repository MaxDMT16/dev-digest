#!/usr/bin/env bash
#
# DevDigest MCP checks — run every automated check of mcp/ with one command.
#
#   ./scripts/mcp.sh              # typecheck + boundaries + unit tests + stdio smoke
#   ./scripts/mcp.sh --quick      # skip the smoke step (it builds dist/)
#   ./scripts/mcp.sh --no-install # never run `npm ci`, even if node_modules is missing
#   ./scripts/mcp.sh --live       # also probe the real API (read-only; skipped if it is down)
#
# Hermetic: no Docker, API or DB needed (units use a fake API, smoke a loopback fake).
# Every step runs even if an earlier one fails; a summary table is printed and the
# exit code is non-zero if any step failed. Mirrors .github/workflows/mcp.yml.
# --live runs mcp/scripts/live-probe.mjs against DEVDIGEST_API_URL (default
# http://127.0.0.1:3001): list_agents + get_conventions only, never run_agent_on_pr.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

RUN_SMOKE=1
INSTALL=1
LIVE=0

for arg in "$@"; do
  case "$arg" in
    --quick)      RUN_SMOKE=0 ;;
    --no-install) INSTALL=0 ;;
    --live)       LIVE=1 ;;
    -h|--help)    sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown flag: $arg" >&2; exit 2 ;;
  esac
done

log()  { printf '\033[1;36m▸ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m! %s\033[0m\n' "$*"; }

# --- prerequisites -----------------------------------------------------------
command -v node >/dev/null || { echo "node not found (need >= 22)"; exit 1; }
command -v npm  >/dev/null || { echo "npm not found"; exit 1; }
node_major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$node_major" -ge 22 ] || { echo "node >= 22 required (found $(node -v))"; exit 1; }

# --- install deps (only if missing) ------------------------------------------
if [ ! -d mcp/node_modules ]; then
  if [ "$INSTALL" -eq 1 ]; then
    log "installing deps in mcp"
    (cd mcp && npm ci)
  else
    warn "mcp/node_modules missing and --no-install given; steps will likely fail"
  fi
fi

# --- steps (never abort on the first failure) --------------------------------
RESULTS=()
FAILED=0

run_step() {
  local name="$1"; shift
  log "$name: $*"
  local start=$SECONDS code=0
  (cd mcp && "$@") || code=$?
  local secs=$((SECONDS - start))
  if [ "$code" -eq 0 ]; then
    RESULTS+=("$(printf '%-18s %-6s %4ss' "$name" PASS "$secs")")
  else
    FAILED=$((FAILED + 1))
    RESULTS+=("$(printf '%-18s %-6s %4ss' "$name" FAIL "$secs")")
  fi
}

run_step typecheck  npm run typecheck
run_step boundaries npm run check:boundaries
run_step unit-tests npm test
if [ "$RUN_SMOKE" -eq 1 ]; then
  run_step smoke npm run test:smoke
else
  log "skipping smoke (--quick)"
fi

if [ "$LIVE" -eq 1 ]; then
  if [ "$RUN_SMOKE" -eq 0 ] && [ ! -f mcp/dist/index.js ]; then
    warn "mcp/dist missing and smoke skipped; building for the live probe"
    run_step build npm run build
  fi
  run_step live-probe node scripts/live-probe.mjs
fi

# --- summary -----------------------------------------------------------------
echo
printf '%-18s %-6s %5s\n' STEP RESULT TIME
printf '%s\n' "${RESULTS[@]}"
echo
if [ "$FAILED" -gt 0 ]; then
  printf '\033[1;31m✗ %d step(s) failed\033[0m\n' "$FAILED"
  exit 1
fi
printf '\033[1;32m✓ all steps passed\033[0m\n'
