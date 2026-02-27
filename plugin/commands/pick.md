---
description: "Pick the next task to work on from todo or bank"
---

Pick the next task to work on.

1. Run `list_tasks` to see the board
2. If there are tasks in **todo**: pick the highest priority one, move it to **in_progress**, and start working on it
3. If **todo** is empty but **bank** has tasks: present up to 3 bank tasks (highest priority first) using `AskUserQuestion` with header "Next task". Once the user picks one, move it to **in_progress** and start working
4. If both are empty: tell the user there's nothing to work on
