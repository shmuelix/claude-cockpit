import fs from "fs";
import path from "path";
import crypto from "crypto";
import { Task, TaskStore, Column, Category, Priority, Note, Attachment } from "./types.js";

const TASKS_FILE = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
  "tasks.json"
);

const LOCK_DIR = TASKS_FILE + ".lock";
const LOCK_STALE_MS = 5000; // 5s stale lock timeout

function withFileLock<T>(fn: () => T): T {
  const deadline = Date.now() + 3000; // 3s max wait
  while (true) {
    try {
      fs.mkdirSync(LOCK_DIR);
      // Write PID + timestamp so we can detect stale locks
      fs.writeFileSync(path.join(LOCK_DIR, "info"), `${process.pid}\n${Date.now()}`);
      break;
    } catch {
      // Lock exists — check if stale
      try {
        const info = fs.readFileSync(path.join(LOCK_DIR, "info"), "utf-8");
        const lockTime = parseInt(info.split("\n")[1], 10);
        if (Date.now() - lockTime > LOCK_STALE_MS) {
          // Stale lock, force remove and retry
          try { fs.rmSync(LOCK_DIR, { recursive: true }); } catch {}
          continue;
        }
      } catch {}
      if (Date.now() >= deadline) {
        // Timeout — force break stale lock
        try { fs.rmSync(LOCK_DIR, { recursive: true }); } catch {}
        continue;
      }
      // Spin wait 10-50ms with jitter
      const wait = 10 + Math.random() * 40;
      const end = Date.now() + wait;
      while (Date.now() < end) {} // busy wait (sync)
    }
  }
  try {
    return fn();
  } finally {
    try { fs.rmSync(LOCK_DIR, { recursive: true }); } catch {}
  }
}

const ORDERS_FILE = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
  "column-orders.json"
);

function readOrders(): Record<string, string[]> {
  try {
    return JSON.parse(fs.readFileSync(ORDERS_FILE, "utf-8"));
  } catch {
    return {};
  }
}

function writeOrders(orders: Record<string, string[]>): void {
  fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders, null, 2), "utf-8");
}

function genId(): string {
  return crypto.randomBytes(4).toString("hex");
}

export function readTasks(): Task[] {
  try {
    const data = fs.readFileSync(TASKS_FILE, "utf-8");
    const store: TaskStore = JSON.parse(data);
    return store.tasks;
  } catch {
    return [];
  }
}

export function writeTasks(tasks: Task[]): void {
  const store: TaskStore = { tasks };
  const tmp = TASKS_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf-8");
  fs.renameSync(tmp, TASKS_FILE);
}

export function getTask(id: string): Task | undefined {
  return readTasks().find((t) => t.id === id);
}

export function createTask(
  title: string,
  category: Category,
  opts?: {
    description?: string;
    column?: Column;
    priority?: Priority;
  }
): Task {
  return withFileLock(() => {
    const tasks = readTasks();
    const now = new Date().toISOString();
    const task: Task = {
      id: genId(),
      title,
      description: opts?.description ?? "",
      column: opts?.column ?? "bank",
      category,
      priority: opts?.priority ?? "medium",
      createdAt: now,
      updatedAt: now,
    };
    tasks.unshift(task);
    writeTasks(tasks);
    return task;
  });
}

export function updateTask(
  id: string,
  updates: Partial<Pick<Task, "title" | "description" | "category" | "priority">>
): Task | undefined {
  return withFileLock(() => {
    const tasks = readTasks();
    const idx = tasks.findIndex((t) => t.id === id);
    if (idx === -1) return undefined;
    // Never allow column changes through updateTask — use moveTask instead
    const { column: _ignored, ...safeUpdates } = updates as any;
    Object.assign(tasks[idx], safeUpdates, { updatedAt: new Date().toISOString() });
    writeTasks(tasks);
    return tasks[idx];
  });
}

export function moveTask(
  id: string,
  column: Column,
  agent?: string
): { task?: Task; error?: string } {
  return withFileLock(() => {
    const tasks = readTasks();
    const task = tasks.find((t) => t.id === id);
    if (!task) return { error: "Task not found" };

    // Agent-specific guards (skip for web UI where agent is undefined)
    if (agent) {
      // Block picking up tasks that are already in_progress by someone else
      if (task.column === "in_progress" && task.claimedBy && task.claimedBy !== agent) {
        if (column === "in_progress") {
          return { error: `Task is already in_progress, claimed by "${task.claimedBy}"` };
        }
        // Only the owning agent can move their task to testing/done
        if (column === "testing" || column === "done") {
          return { error: `Only "${task.claimedBy}" can move this task to ${column}` };
        }
      }

      // Enforce claim when moving to in_progress
      if (column === "in_progress") {
        if (task.claimedBy && task.claimedBy !== agent) {
          return { error: `Task is claimed by "${task.claimedBy}" — claim it first` };
        }
        // Auto-claim
        task.claimedBy = agent;
      }
    }

    task.column = column;
    // Clear claim when task completes
    if (column === "done" || column === "testing") {
      task.claimedBy = undefined;
    }
    task.updatedAt = new Date().toISOString();
    writeTasks(tasks);
    return { task };
  });
}

export function claimTask(
  id: string,
  agent: string
): { success: boolean; task?: Task; error?: string } {
  return withFileLock(() => {
    const tasks = readTasks();
    const task = tasks.find((t) => t.id === id);
    if (!task) return { success: false, error: "Task not found" };
    if (task.claimedBy && task.claimedBy !== agent) {
      return {
        success: false,
        error: `Already claimed by "${task.claimedBy}"`,
        task,
      };
    }
    // Reject if task is already in_progress without a claim (shouldn't happen, but guard it)
    if (task.column === "in_progress" && !task.claimedBy) {
      return {
        success: false,
        error: `Task is already in_progress (unclaimed — may be stale)`,
        task,
      };
    }
    // Reject claiming tasks that are done/testing — pick from todo/bank
    if (task.column === "testing" || task.column === "done") {
      return {
        success: false,
        error: `Task is in ${task.column} — pick a todo or bank task instead`,
        task,
      };
    }
    task.claimedBy = agent;
    task.updatedAt = new Date().toISOString();
    writeTasks(tasks);

    // Re-read and verify we actually hold the claim (double-check)
    const verify = readTasks().find((t) => t.id === id);
    if (verify?.claimedBy !== agent) {
      return {
        success: false,
        error: `Claim race detected — claimed by "${verify?.claimedBy}"`,
        task: verify,
      };
    }

    return { success: true, task };
  });
}

export function unclaimTask(id: string): Task | undefined {
  return withFileLock(() => {
    const tasks = readTasks();
    const task = tasks.find((t) => t.id === id);
    if (!task) return undefined;
    task.claimedBy = undefined;
    task.updatedAt = new Date().toISOString();
    writeTasks(tasks);
    return task;
  });
}

export function deleteTask(id: string): boolean {
  return withFileLock(() => {
    const tasks = readTasks();
    const idx = tasks.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    tasks.splice(idx, 1);
    writeTasks(tasks);
    return true;
  });
}

export function getTasksByColumn(): Record<Column, Task[]> {
  const tasks = readTasks();
  const orders = readOrders();
  const result: Record<Column, Task[]> = {
    archive: [],
    bank: [],
    todo: [],
    in_progress: [],
    testing: [],
    done: [],
  };
  for (const t of tasks) {
    if (result[t.column]) {
      result[t.column].push(t);
    }
  }
  for (const col of Object.keys(result) as Column[]) {
    const explicit = orders[col];
    if (explicit && explicit.length > 0) {
      const posMap = new Map(explicit.map((id, i) => [id, i]));
      result[col].sort((a, b) => {
        const ai = posMap.get(a.id);
        const bi = posMap.get(b.id);
        // Tasks not in explicit order (newly added) appear at the top, last updated first
        if (ai === undefined && bi === undefined) {
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        }
        if (ai === undefined) return -1;
        if (bi === undefined) return 1;
        return ai - bi;
      });
    } else {
      // Default: last updated first
      result[col].sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
    }
  }
  return result;
}

export function reorderTasks(column: Column, orderedIds: string[]): void {
  const orders = readOrders();
  orders[column] = orderedIds;
  writeOrders(orders);
}

const UPLOADS_DIR = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
  "uploads"
);

export function getUploadsDir(): string {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  return UPLOADS_DIR;
}

export function addNote(taskId: string, text: string): Note | undefined {
  return withFileLock(() => {
    const tasks = readTasks();
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return undefined;
    const note: Note = {
      id: genId(),
      text,
      createdAt: new Date().toISOString(),
    };
    if (!task.notes) task.notes = [];
    task.notes.push(note);
    task.updatedAt = new Date().toISOString();
    writeTasks(tasks);
    return note;
  });
}

export function deleteNote(taskId: string, noteId: string): boolean {
  return withFileLock(() => {
    const tasks = readTasks();
    const task = tasks.find((t) => t.id === taskId);
    if (!task || !task.notes) return false;
    const idx = task.notes.findIndex((n) => n.id === noteId);
    if (idx === -1) return false;
    task.notes.splice(idx, 1);
    task.updatedAt = new Date().toISOString();
    writeTasks(tasks);
    return true;
  });
}

export function addAttachment(
  taskId: string,
  filename: string,
  mimeType: string
): Attachment | undefined {
  return withFileLock(() => {
    const tasks = readTasks();
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return undefined;
    const attachment: Attachment = {
      id: genId(),
      filename,
      mimeType,
      createdAt: new Date().toISOString(),
    };
    if (!task.attachments) task.attachments = [];
    task.attachments.push(attachment);
    task.updatedAt = new Date().toISOString();
    writeTasks(tasks);
    return attachment;
  });
}

export function deleteAttachment(taskId: string, attachmentId: string): boolean {
  return withFileLock(() => {
    const tasks = readTasks();
    const task = tasks.find((t) => t.id === taskId);
    if (!task || !task.attachments) return false;
    const idx = task.attachments.findIndex((a) => a.id === attachmentId);
    if (idx === -1) return false;
    const att = task.attachments[idx];
    const filePath = path.join(getUploadsDir(), att.filename);
    try {
      fs.unlinkSync(filePath);
    } catch {}
    task.attachments.splice(idx, 1);
    task.updatedAt = new Date().toISOString();
    writeTasks(tasks);
    return true;
  });
}

export function watchTasks(cb: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastContent = "";
  try {
    lastContent = fs.readFileSync(TASKS_FILE, "utf-8");
  } catch {}

  const notify = () => {
    try {
      const content = fs.readFileSync(TASKS_FILE, "utf-8");
      if (content !== lastContent) {
        lastContent = content;
        cb();
      }
    } catch {}
  };

  // Watch the directory (catches atomic rename on macOS) + the file itself
  const dir = path.dirname(TASKS_FILE);
  const dirWatcher = fs.watch(dir, (_event, filename) => {
    if (filename === path.basename(TASKS_FILE)) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(notify, 100);
    }
  });

  // Polling fallback every 2s in case fs.watch misses events
  const poll = setInterval(notify, 2000);

  return () => {
    dirWatcher.close();
    clearInterval(poll);
    if (timer) clearTimeout(timer);
  };
}
