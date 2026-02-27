---
description: "Mark the current in-progress task as done and move to next"
---

Finish the current task.

1. Run `list_tasks` to find the task currently in **in_progress**
2. If there's an in-progress task:
   - Add a note summarizing what was accomplished
   - Move it to **done** (or **testing** if it needs human verification)
   - Then immediately pick the next todo task (same as /pick behavior)
3. If no task is in progress: tell the user there's nothing to finish
