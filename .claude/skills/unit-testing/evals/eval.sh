#!/usr/bin/env bash
# Helper for the unit-testing skill evals. Run from anywhere.
#   eval.sh setup <iteration-dir>   stage fixtures for with_skill/without_skill runs
#   eval.sh collect <iteration-dir> copy generated tests to outputs/, drop staging, print metrics
#   eval.sh metrics <iteration-dir> print mechanical metrics only
#   eval.sh clean                   remove the staging folder
set -euo pipefail
EVALS="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$EVALS/../../../.." && pwd)"
STAGE="$REPO/reviewer-core/.eval"
cases() { for d in "$EVALS"/*/; do [ -f "$d/prompt.md" ] && basename "$d"; done; }

metrics() {
  printf '%-34s %7s %9s %6s %6s %6s %6s\n' run expects commented fakeT afterE snap mockLLM
  for f in "$1"/*/*/outputs/*.test.ts; do
    [ -f "$f" ] || continue
    rel="${f#$1/}"; rel="${rel%/outputs/*}"
    n=$(grep -c 'expect(' "$f" || true)
    c=$(awk '/^[ \t]*\/\//{c=1;next} /expect\(/{if(c)k++;c=0;next} {c=0} END{print k+0}' "$f")
    printf '%-34s %7s %9s %6s %6s %6s %6s\n' "$rel" "$n" "$c" \
      "$(grep -c 'useFakeTimers' "$f" || true)" "$(grep -c 'afterEach' "$f" || true)" \
      "$(grep -c 'Snapshot' "$f" || true)" "$(grep -c 'MockLLMProvider' "$f" || true)"
  done
}

case "${1:-}" in
  setup)
    it="${2:?iteration dir}"; mkdir -p "$STAGE"; cp "$EVALS/vitest.config.ts" "$STAGE/"
    for c in $(cases); do for k in with_skill without_skill; do
      mkdir -p "$STAGE/$c/$k" "$it/$c/$k/outputs"; cp "$EVALS/$c"/files/* "$STAGE/$c/$k/"
    done; done
    echo "Staged in $STAGE. Run a case:"
    echo "  cd $REPO/reviewer-core && npx vitest run --config .eval/vitest.config.ts .eval/<case>/<config>" ;;
  collect)
    it="${2:?iteration dir}"
    for c in $(cases); do for k in with_skill without_skill; do
      cp "$STAGE/$c/$k"/*.test.ts "$it/$c/$k/outputs/" 2>/dev/null || echo "missing: $c/$k"
    done; done
    rm -rf "$STAGE"; metrics "$it" ;;
  metrics) metrics "${2:?iteration dir}" ;;
  clean) rm -rf "$STAGE" ;;
  *) sed -n 2,6p "$0"; exit 1 ;;
esac
