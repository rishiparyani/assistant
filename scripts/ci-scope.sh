#!/usr/bin/env bash
# Which checks a change needs (decision 2026-12-15 "Checks by what changed").
# Prints "telegram" when every changed file belongs to the Telegram groups feature (its code,
# its tests, its journeys) or is only words (docs, tasks, Markdown); "all" for anything else,
# and whenever the change can't be worked out. Usage: scripts/ci-scope.sh <base commit or ref>
set -u
base="${1:-}"
files="$(git diff --name-only "$base" HEAD 2>/dev/null)" || { echo all; exit 0; }
[ -n "$base" ] && [ -n "$files" ] || { echo all; exit 0; }
while IFS= read -r file; do
  case "$file" in
    apps/worker/src/core/telegram/*) ;;
    apps/worker/test/telegram*) ;;
    apps/e2e/journeys/telegram-*) ;;
    docs/* | tasks/*) ;;
    .github/* | scripts/*) echo all; exit 0 ;;
    *.md) ;;
    *) echo all; exit 0 ;;
  esac
done <<< "$files"
echo telegram
