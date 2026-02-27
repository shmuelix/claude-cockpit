---
description: "Create a new task on the kanban board"
argument-hint: "[task title and description]"
---

Create a new task on the kanban board.

1. Parse the user's input for a task title and description
2. If the input is vague, ask for clarification
3. Use `create_task` to add it to the board:
   - Default column: **bank** (unless the user specifies otherwise)
   - Default priority: **medium** (unless the user specifies otherwise)
   - Pick the most appropriate category from: bug, ui-ux, briefing-ai, slothcop, gamification, interaction, visual, audio, pro, deployment
4. Confirm the task was created with its ID and details
