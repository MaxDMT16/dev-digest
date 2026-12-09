#!/usr/bin/env bash
# Runs the skill's evals with the LLM-grader model pinned, so CI does not depend on
# the claude CLI default. Extra args are passed through (e.g. --case 'stale-*').
#   run-llm-graders.sh [claude plugin eval options]
set -euo pipefail
JUDGE_MODEL="${JUDGE_MODEL:-haiku}"
SKILL="$(cd "$(dirname "$0")/.." && pwd)"
exec claude plugin eval "$SKILL" --judge-model "$JUDGE_MODEL" --allow-tools Write,Edit,Bash --scaffold "$@"
