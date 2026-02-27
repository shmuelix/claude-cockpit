---
description: "Show kanban board status — task counts, in-progress work, and what's next"
---

Show the current kanban board status.

1. Run `list_tasks` using the claude-cockpit MCP tools
2. Display a compact summary:
   - Task counts per column (bank, todo, in_progress, testing, done)
   - Any tasks currently in_progress (with titles)
   - Next task in todo (if any)
   - Any high/critical priority tasks in bank worth flagging
3. Keep the output brief — aim for 5-10 lines max
