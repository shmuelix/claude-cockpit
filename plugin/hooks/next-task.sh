#!/bin/bash
# PostToolUse hook: Update terminal title on task moves, and prompt next task on completion.

INPUT=$(cat)

TOOL_NAME=$(echo "$INPUT" | jq -r '.tool_name // ""')
COLUMN=$(echo "$INPUT" | jq -r '.tool_input.column // ""')
TASK_ID=$(echo "$INPUT" | jq -r '.tool_input.id // ""')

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

# Set terminal title when task moves to in_progress
if [[ "$TOOL_NAME" == *"move_task"* ]] && [[ "$COLUMN" == "in_progress" ]]; then
  if [ -f "$TASKS_FILE" ] && [ -n "$TASK_ID" ]; then
    TITLE=$(jq -r --arg id "$TASK_ID" '.tasks[] | select(.id==$id) | .title' "$TASKS_FILE" 2>/dev/null)
    if [ -n "$TITLE" ] && [ "$TITLE" != "null" ]; then
      printf '\033]2;%s\033\\' "🔨 ${TITLE}" > /dev/tty 2>/dev/null
    fi
  fi
  exit 0
fi

# On task completion: clear title and prompt next task
if [[ "$TOOL_NAME" == *"move_task"* ]] && [[ "$COLUMN" == "done" || "$COLUMN" == "testing" ]]; then
  printf '\033]2;%s\033\\' "✅ Task done — picking next..." > /dev/tty 2>/dev/null
  echo '{"systemMessage":"TASK COMPLETED — AUTO-CONTINUE WORKFLOW: 1) Run list_tasks now. 2) If there are todo tasks, pick the highest priority UNCLAIMED one (no 🔒), call claim_task first, then move it to in_progress, and start working immediately. 3) If todo is empty but bank has tasks, present the user with up to 3 bank tasks as options using AskUserQuestion (header: \"Next task\", question: \"Todo is empty. Which bank task should I work on next?\") — list the top 3 by priority as options with their title and description. Do NOT stop or wait for further instructions — act now."}' >&2
  exit 2
fi

exit 0
