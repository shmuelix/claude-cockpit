import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  readTasks,
  getTask,
  createTask,
  updateTask,
  moveTask,
  claimTask,
  unclaimTask,
  getTasksByColumn,
  addNote,
  deleteTask,
} from "./store.js";
import type { Column, Category, Priority } from "./types.js";
import {
  listSnoozeTasks,
  createSnoozeTask,
  updateSnoozeTask,
  deleteSnoozeTask,
} from "./snooze-api.js";

const server = new McpServer({
  name: "claude-cockpit",
  version: "1.0.0",
});

// Tool: list_tasks
server.tool(
  "list_tasks",
  "List all Kanban tasks grouped by column. Optionally filter by category.",
  { category: z.string().optional().describe("Filter by category (e.g. bug, ui-ux, slothcop)") },
  async ({ category }) => {
    const byColumn = getTasksByColumn();
    const lines: string[] = [];

    for (const col of ["archive", "bank", "todo", "in_progress", "testing", "done"] as Column[]) {
      let tasks = byColumn[col];
      if (category) {
        tasks = tasks.filter((t) => t.category === category);
      }
      lines.push(`\n## ${col.toUpperCase()} (${tasks.length})`);
      for (const t of tasks) {
        const claim = t.claimedBy ? ` ⛔ TAKEN by ${t.claimedBy} — DO NOT WORK ON THIS` : "";
        lines.push(
          `  [${t.id}] ${t.priority === "critical" ? "🔴" : t.priority === "high" ? "🟠" : "🟡"} ${t.title} (${t.category})${claim}`
        );
      }
    }

    const total = readTasks().length;
    return {
      content: [{ type: "text" as const, text: `Kanban Board (${total} tasks)\n\n⚠️ IMPORTANT: Only work on tasks you have successfully claimed with claim_task. Tasks marked ⛔ are taken by another agent — skip them and pick a different task.${lines.join("\n")}` }],
    };
  }
);

// Tool: get_task
server.tool(
  "get_task",
  "Get full details of a specific task by ID. Requires 'agent' param — will block details if another agent owns the task.",
  {
    id: z.string().describe("Task ID (8-char hex)"),
    agent: z.string().optional().describe("Your agent name — required to verify you own this task"),
  },
  async ({ id, agent }) => {
    const task = getTask(id);
    if (!task) {
      return { content: [{ type: "text" as const, text: `Task ${id} not found.` }] };
    }

    // Block details if task is claimed by another agent
    if (task.claimedBy && agent && task.claimedBy !== agent) {
      return {
        content: [{
          type: "text" as const,
          text: `⛔ BLOCKED: Task [${id}] "${task.title}" is claimed by "${task.claimedBy}". You MUST NOT work on this task. Pick a different unclaimed task from the todo column.`,
        }],
      };
    }

    // Warn if task is in_progress/testing/done and not claimed by this agent
    if ((task.column === "in_progress" || task.column === "testing" || task.column === "done") && task.claimedBy !== agent) {
      return {
        content: [{
          type: "text" as const,
          text: `⛔ BLOCKED: Task [${id}] "${task.title}" is in ${task.column}${task.claimedBy ? ` (claimed by "${task.claimedBy}")` : ""}. Do NOT work on this task. Pick an unclaimed task from the todo column instead.`,
        }],
      };
    }

    const lines = [
      `# ${task.title}`,
      `ID: ${task.id}`,
      `Column: ${task.column}`,
      `Category: ${task.category}`,
      `Priority: ${task.priority}`,
      ...(task.claimedBy ? [`Claimed by: ${task.claimedBy}`] : []),
      `Created: ${task.createdAt}`,
      `Updated: ${task.updatedAt}`,
      "",
      task.description || "(no description)",
    ];
    if (task.notes?.length) {
      lines.push("", `## Notes (${task.notes.length})`);
      for (const n of task.notes) {
        lines.push(`  [${n.id}] ${n.createdAt}: ${n.text}`);
      }
    }
    if (task.attachments?.length) {
      lines.push("", `## Attachments (${task.attachments.length})`);
      for (const a of task.attachments) {
        lines.push(`  [${a.id}] ${a.filename} (${a.mimeType})`);
      }
    }
    return { content: [{ type: "text" as const, text: lines.join("\n") }] };
  }
);

// Tool: move_task
server.tool(
  "move_task",
  "Move a task to a different column. Moving to in_progress requires 'agent' param and auto-claims the task. Fails if another agent already claimed it.",
  {
    id: z.string().describe("Task ID"),
    column: z.enum(["archive", "bank", "todo", "in_progress", "testing", "done"]).describe("Target column"),
    agent: z.string().optional().describe("Agent name (REQUIRED when moving to in_progress)"),
  },
  async ({ id, column, agent }) => {
    const result = moveTask(id, column, agent);
    if (result.error) {
      return { content: [{ type: "text" as const, text: `Error: ${result.error}` }] };
    }
    return {
      content: [{ type: "text" as const, text: `Moved "${result.task!.title}" → ${column.toUpperCase()}` }],
    };
  }
);

// Tool: claim_task
server.tool(
  "claim_task",
  "Claim a task so no other agent can work on it. Fails if already claimed by someone else. Use this BEFORE moving a task to in_progress.",
  {
    id: z.string().describe("Task ID"),
    agent: z.string().describe("Name of the agent claiming the task"),
  },
  async ({ id, agent }) => {
    const result = claimTask(id, agent);
    if (!result.success) {
      return {
        content: [
          {
            type: "text" as const,
            text: `CLAIM FAILED for [${id}]: ${result.error}. Pick a different task.`,
          },
        ],
      };
    }
    return {
      content: [
        {
          type: "text" as const,
          text: `Claimed "${result.task!.title}" for ${agent}`,
        },
      ],
    };
  }
);

// Tool: unclaim_task
server.tool(
  "unclaim_task",
  "Release a claim on a task, making it available for other agents.",
  {
    id: z.string().describe("Task ID"),
  },
  async ({ id }) => {
    const task = unclaimTask(id);
    if (!task) {
      return { content: [{ type: "text" as const, text: `Task ${id} not found.` }] };
    }
    return {
      content: [
        { type: "text" as const, text: `Released claim on "${task.title}"` },
      ],
    };
  }
);

// Tool: create_task
server.tool(
  "create_task",
  "Create a new task on the Kanban board. Cannot create directly into in_progress — use move_task after creating.",
  {
    title: z.string().describe("Task title"),
    category: z
      .enum([
        "bug", "ui-ux", "briefing-ai", "slothcop", "gamification",
        "interaction", "visual", "audio", "pro", "deployment", "security",
      ])
      .describe("Task category"),
    description: z.string().optional().describe("Task description"),
    priority: z.enum(["low", "medium", "high", "critical"]).optional().describe("Task priority"),
    column: z.enum(["archive", "bank", "todo"]).optional().describe("Initial column (default: bank). Cannot be in_progress/testing/done."),
  },
  async ({ title, category, description, priority, column }) => {
    const task = createTask(title, category as Category, {
      description,
      priority: priority as Priority | undefined,
      column: (column as Column) ?? "bank",
    });
    return {
      content: [
        {
          type: "text" as const,
          text: `Created task [${task.id}] "${task.title}" in ${task.column.toUpperCase()} (${task.category}, ${task.priority})`,
        },
      ],
    };
  }
);

// Tool: update_task
server.tool(
  "update_task",
  "Update fields on an existing task. To change columns, use move_task instead.",
  {
    id: z.string().describe("Task ID"),
    title: z.string().optional().describe("New title"),
    description: z.string().optional().describe("New description"),
    category: z
      .enum([
        "bug", "ui-ux", "briefing-ai", "slothcop", "gamification",
        "interaction", "visual", "audio", "pro", "deployment", "security",
      ])
      .optional()
      .describe("New category"),
    priority: z.enum(["low", "medium", "high", "critical"]).optional().describe("New priority"),
  },
  async ({ id, title, description, category, priority }) => {
    const updates: Record<string, string> = {};
    if (title) updates.title = title;
    if (description) updates.description = description;
    if (category) updates.category = category;
    if (priority) updates.priority = priority;

    const task = updateTask(id, updates as any);
    if (!task) {
      return { content: [{ type: "text" as const, text: `Task ${id} not found.` }] };
    }
    return {
      content: [
        { type: "text" as const, text: `Updated task [${task.id}] "${task.title}"` },
      ],
    };
  }
);

// Tool: add_note
server.tool(
  "add_note",
  "Add a note to a task.",
  {
    id: z.string().describe("Task ID"),
    text: z.string().describe("Note text"),
  },
  async ({ id, text }) => {
    const note = addNote(id, text);
    if (!note) {
      return { content: [{ type: "text" as const, text: `Task ${id} not found.` }] };
    }
    return {
      content: [
        { type: "text" as const, text: `Added note [${note.id}] to task ${id}` },
      ],
    };
  }
);

// Tool: delete_task
server.tool(
  "delete_task",
  "Permanently delete a task from the Kanban board.",
  {
    id: z.string().describe("Task ID"),
  },
  async ({ id }) => {
    const task = getTask(id);
    if (!task) {
      return { content: [{ type: "text" as const, text: `Task ${id} not found.` }] };
    }
    const title = task.title;
    deleteTask(id);
    return {
      content: [{ type: "text" as const, text: `Deleted task [${id}] "${title}"` }],
    };
  }
);

// Tool: fetch_calendar
const CALENDAR_FEED_URL = process.env.CALENDAR_FEED_URL || "";

function parseICalEvents(icalText: string): Array<{ uid: string; summary: string }> {
  const events: Array<{ uid: string; summary: string }> = [];
  const blocks = icalText.split("BEGIN:VEVENT");
  for (const block of blocks.slice(1)) {
    const end = block.indexOf("END:VEVENT");
    if (end === -1) continue;
    const text = block.substring(0, end);
    const uid = text.match(/UID:(.+)/)?.[1]?.trim() || "";
    const summary = text.match(/SUMMARY:(.+)/)?.[1]?.trim() || "";
    if (summary) events.push({ uid, summary });
  }
  return events;
}

server.tool(
  "fetch_calendar",
  "Fetch Snooze app calendar feed and return NEW events not yet on the board. Review the results and use create_task to import only project-related items (skip personal errands, appointments, shopping, etc).",
  {},
  async () => {
    try {
      const response = await fetch(CALENDAR_FEED_URL);
      if (!response.ok) {
        return { content: [{ type: "text" as const, text: "Failed to fetch calendar feed." }] };
      }
      const icalText = await response.text();
      const events = parseICalEvents(icalText);

      const existingTasks = readTasks();
      const existingTitles = new Set(existingTasks.map((t) => t.title.toLowerCase().trim()));

      const newEvents = events.filter((e) => !existingTitles.has(e.summary.toLowerCase().trim()));

      if (newEvents.length === 0) {
        return {
          content: [{
            type: "text" as const,
            text: `No new events. All ${events.length} calendar events already exist on the board.`,
          }],
        };
      }

      const lines = newEvents.map((e, i) => `${i + 1}. ${e.summary}`);
      return {
        content: [{
          type: "text" as const,
          text: `Found ${newEvents.length} new events (${events.length - newEvents.length} already on board).\n\nReview these and use create_task for Snooze app development items ONLY. Skip personal tasks.\n\n${lines.join("\n")}`,
        }],
      };
    } catch {
      return { content: [{ type: "text" as const, text: "Error fetching calendar feed." }] };
    }
  }
);

// ─── Snooze App Task Tools (Firestore CRUD via API) ───

server.tool(
  "snooze_list_tasks",
  "List Snooze app tasks from Firestore. Returns active tasks by default.",
  {
    completed: z.boolean().optional().describe("Include completed tasks (default: false)"),
  },
  async ({ completed }) => {
    try {
      const tasks = await listSnoozeTasks(completed ?? false);
      if (tasks.length === 0) {
        return { content: [{ type: "text" as const, text: "No tasks found." }] };
      }
      const lines = tasks.map((t) => {
        const flags = [
          t.completed ? "✅" : "",
          t.isUrgent ? "🔴" : "",
          t.tag ? `[${t.tag}]` : "",
          t.dueDate ? `due:${new Date(t.dueDate).toLocaleDateString()}` : "",
          t.snoozedUntil ? `snoozed:${new Date(t.snoozedUntil).toLocaleDateString()}` : "",
        ].filter(Boolean).join(" ");
        return `  [${t.id}] ${t.text}${flags ? " " + flags : ""}`;
      });
      return {
        content: [{ type: "text" as const, text: `Snooze Tasks (${tasks.length}):\n${lines.join("\n")}` }],
      };
    } catch (e: any) {
      return { content: [{ type: "text" as const, text: `Error: ${e.message}` }] };
    }
  }
);

server.tool(
  "snooze_create_task",
  "Create a new task in the Snooze app.",
  {
    text: z.string().describe("Task text"),
    notes: z.string().optional().describe("Task notes"),
    tag: z.string().optional().describe("Task tag/category"),
    dueDate: z.number().optional().describe("Due date as Unix timestamp (ms)"),
  },
  async ({ text, notes, tag, dueDate }) => {
    try {
      const task = await createSnoozeTask(text, { notes, tag, dueDate });
      return {
        content: [{ type: "text" as const, text: `Created Snooze task [${task.id}] "${task.text}"` }],
      };
    } catch (e: any) {
      return { content: [{ type: "text" as const, text: `Error: ${e.message}` }] };
    }
  }
);

server.tool(
  "snooze_update_task",
  "Update an existing Snooze app task.",
  {
    id: z.string().describe("Task ID"),
    text: z.string().optional().describe("New task text"),
    notes: z.string().optional().describe("New notes"),
    tag: z.string().optional().describe("New tag"),
    dueDate: z.number().optional().describe("New due date (ms timestamp)"),
    completed: z.boolean().optional().describe("Mark as completed"),
    isUrgent: z.boolean().optional().describe("Toggle urgent mode"),
  },
  async ({ id, text, notes, tag, dueDate, completed, isUrgent }) => {
    try {
      const updates: Record<string, any> = {};
      if (text !== undefined) updates.text = text;
      if (notes !== undefined) updates.notes = notes;
      if (tag !== undefined) updates.tag = tag;
      if (dueDate !== undefined) updates.dueDate = dueDate;
      if (completed !== undefined) updates.completed = completed;
      if (isUrgent !== undefined) updates.isUrgent = isUrgent;
      const task = await updateSnoozeTask(id, updates);
      return {
        content: [{ type: "text" as const, text: `Updated Snooze task [${task.id}] "${task.text}"` }],
      };
    } catch (e: any) {
      return { content: [{ type: "text" as const, text: `Error: ${e.message}` }] };
    }
  }
);

server.tool(
  "snooze_delete_task",
  "Delete a task from the Snooze app.",
  {
    id: z.string().describe("Task ID to delete"),
  },
  async ({ id }) => {
    try {
      await deleteSnoozeTask(id);
      return { content: [{ type: "text" as const, text: `Deleted Snooze task [${id}]` }] };
    } catch (e: any) {
      return { content: [{ type: "text" as const, text: `Error: ${e.message}` }] };
    }
  }
);

server.tool(
  "snooze_complete_task",
  "Mark a Snooze app task as completed.",
  {
    id: z.string().describe("Task ID to complete"),
  },
  async ({ id }) => {
    try {
      const task = await updateSnoozeTask(id, { completed: true });
      return {
        content: [{ type: "text" as const, text: `Completed Snooze task [${task.id}] "${task.text}" ✅` }],
      };
    } catch (e: any) {
      return { content: [{ type: "text" as const, text: `Error: ${e.message}` }] };
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(console.error);
