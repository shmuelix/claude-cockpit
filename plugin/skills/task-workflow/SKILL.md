---
name: task-workflow
description: Use when starting a session, finishing a task, looking for work, or managing the kanban board. Triggers on "what should I work on", "next task", "task board", "kanban", "start working", "list tasks", or when a task is completed.
version: 1.1.0
---

# Claude Cockpit — Task Workflow

You are connected to a kanban task board via the `claude-cockpit` MCP tools.

## Board Columns

| Column | Meaning |
|--------|---------|
| **bank** | Backlog / ideas. NOT approved for work. |
| **todo** | Approved and ready. Pick from here. |
| **in_progress** | Currently in progress. |
| **testing** | Needs human verification. |
| **done** | Completed. |

## Workflow Rules

1. **On session start**, run `list_tasks` to see the board.
2. **Pick the next task** from **todo** — highest priority first. If priorities are equal, pick the oldest task. Move it to **in_progress**, then start working.
3. **Announce before starting** — briefly tell the user what you're about to do and your approach. Keep it to 1-2 sentences.
4. **Todo tasks need no permission** — they are pre-approved. Just do them.
5. **Bank tasks require permission** — if todo is empty, present up to 3 bank tasks (highest priority first) as options using `AskUserQuestion` with header "Next task" and question "Todo is empty. Which bank task should I work on next?". Each option should show the task title and a brief description. Once the user picks one, move it to **todo**, then to **in_progress**, and start working.
6. **When you finish a task**, give a one-line summary of what you did, then move it:
   - To **done** if trivial, or if it has tests/verification you can run yourself.
   - To **testing** only for things that need human verification.
   Then **immediately pick the next todo task** and keep going.
7. **Ask questions** if a task is unclear or ambiguous. Don't guess.
8. **Don't stop** after one task. Keep working through todo until it's empty or the user says stop.

## Handling Blockers

- If you hit a blocker mid-task, add a note explaining why, move the task back to **todo**, and pick the next task instead of stopping.
- If a task turns out to be much larger than expected, add a note, break it into subtasks (`create_task`), and ask the user before continuing.

## Task Hygiene

- Add notes (`add_note`) as you work — especially for decisions and blockers.
- Update task descriptions if you discover new requirements.
- Create new tasks (`create_task`) if you find work that needs tracking.

## Session End

Before ending a session, summarize:
- What was completed
- What's still in **in_progress**
- Any blockers or questions found
