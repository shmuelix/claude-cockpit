#!/bin/bash
# SessionStart hook: Show board summary when Claude starts a session.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TASKS_FILE="${SCRIPT_DIR}/../../tasks.json"

if [ -n "$CLAUDE_PLUGIN_ROOT" ]; then
  for candidate in \
    "${CLAUDE_PLUGIN_ROOT}/../../tasks.json" \
    "$(dirname "$CLAUDE_PLUGIN_ROOT")/tasks.json"; do
    if [ -f "$candidate" ]; then
      TASKS_FILE="$candidate"
      break
    fi
  done
fi

if [ ! -f "$TASKS_FILE" ]; then
  echo "No tasks.json found"
  exit 0
fi

TASKS=$(cat "$TASKS_FILE")

BANK=$(echo "$TASKS" | jq '[.tasks[] | select(.column=="bank")] | length')
TODO=$(echo "$TASKS" | jq '[.tasks[] | select(.column=="todo")] | length')
IN_PROG=$(echo "$TASKS" | jq '[.tasks[] | select(.column=="in_progress")] | length')
TESTING=$(echo "$TASKS" | jq '[.tasks[] | select(.column=="testing")] | length')
DONE=$(echo "$TASKS" | jq '[.tasks[] | select(.column=="done")] | length')

STATUS="Board: bank=${BANK} | todo=${TODO} | in_progress=${IN_PROG} | testing=${TESTING} | done=${DONE}"

if [ "$IN_PROG" -gt 0 ] 2>/dev/null; then
  IN_PROGRESS=$(echo "$TASKS" | jq -r '[.tasks[] | select(.column=="in_progress")] | map(.title) | join(", ")')
  STATUS="${STATUS} | In progress: ${IN_PROGRESS}"
  # Set Ghostty terminal title to current task
  printf '\033]2;%s\033\\' "🔨 ${IN_PROGRESS}" > /dev/tty 2>/dev/null
fi

NEXT=$(echo "$TASKS" | jq -r '
  [.tasks[] | select(.column=="todo")]
  | sort_by(
      (if .priority == "critical" then 0
       elif .priority == "high" then 1
       elif .priority == "medium" then 2
       else 3 end),
      .createdAt
    )
  | first
  | if . then "\(.title) [\(.priority)]" else empty end
')

if [ -n "$NEXT" ]; then
  STATUS="${STATUS} | Next: ${NEXT}"
elif [ "$TODO" -eq 0 ] 2>/dev/null && [ "$BANK" -gt 0 ] 2>/dev/null; then
  STATUS="${STATUS} | Todo empty, ${BANK} in bank"
fi

echo "$STATUS"
exit 0
