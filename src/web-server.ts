import express from "express";
import { createServer } from "http";
import { WebSocketServer, WebSocket } from "ws";
import path from "path";
import fs from "fs";
import {
  readTasks,
  createTask,
  updateTask,
  moveTask,
  deleteTask,
  getTask,
  watchTasks,
  addNote,
  deleteNote,
  addAttachment,
  deleteAttachment,
  getUploadsDir,
  reorderTasks,
} from "./store.js";
import { deleteSnoozeTask } from "./snooze-api.js";
import type { Category, Column, Priority } from "./types.js";

const PORT = 3333;
const app = express();
app.use(express.json({ limit: "10mb" }));

const publicDir = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
  "public"
);
app.use(express.static(publicDir));
app.use("/uploads", express.static(getUploadsDir()));

// REST API
app.get("/api/tasks", (_req, res) => {
  res.json(readTasks());
});

app.post("/api/tasks", async (req, res) => {
  const { title, description, priority, column } = req.body;
  let { category } = req.body;
  if (!title) {
    res.status(400).json({ error: "title required" });
    return;
  }
  if (!category || category === "auto") {
    category = await classifyTaskCategory(title);
  }
  const task = createTask(title, category as Category, {
    description,
    priority: priority as Priority | undefined,
    column: column as Column | undefined,
  });
  res.status(201).json(task);
  broadcast();
});

app.get("/api/tasks/:id", (req, res) => {
  const task = getTask(req.params.id);
  if (!task) {
    res.status(404).json({ error: "not found" });
    return;
  }
  res.json(task);
});

app.patch("/api/tasks/:id", (req, res) => {
  const task = updateTask(req.params.id, req.body);
  if (!task) {
    res.status(404).json({ error: "not found" });
    return;
  }
  res.json(task);
  broadcast();
});

app.patch("/api/tasks/:id/move", (req, res) => {
  const { column } = req.body;
  if (!column) {
    res.status(400).json({ error: "column required" });
    return;
  }
  const result = moveTask(req.params.id, column as Column);
  if (result.error) {
    res.status(result.error === "Task not found" ? 404 : 409).json({ error: result.error });
    return;
  }
  res.json(result.task);
  broadcast();
});

app.post("/api/tasks/reorder", (req, res) => {
  const { column, ids } = req.body;
  if (!column || !Array.isArray(ids)) {
    res.status(400).json({ error: "column and ids required" });
    return;
  }
  reorderTasks(column as Column, ids);
  res.json({ ok: true });
  broadcast();
});

app.delete("/api/tasks/:id", (req, res) => {
  const ok = deleteTask(req.params.id);
  if (!ok) {
    res.status(404).json({ error: "not found" });
    return;
  }
  res.json({ ok: true });
  broadcast();
});

// Notes
app.post("/api/tasks/:id/notes", (req, res) => {
  const { text } = req.body;
  if (!text) {
    res.status(400).json({ error: "text required" });
    return;
  }
  const note = addNote(req.params.id, text);
  if (!note) {
    res.status(404).json({ error: "not found" });
    return;
  }
  res.status(201).json(note);
  broadcast();
});

app.delete("/api/tasks/:id/notes/:noteId", (req, res) => {
  const ok = deleteNote(req.params.id, req.params.noteId);
  if (!ok) {
    res.status(404).json({ error: "not found" });
    return;
  }
  res.json({ ok: true });
  broadcast();
});

// Attachments
app.post("/api/tasks/:id/attachments", (req, res) => {
  const { data, filename, mimeType } = req.body;
  if (!data || !mimeType) {
    res.status(400).json({ error: "data and mimeType required" });
    return;
  }
  const task = getTask(req.params.id);
  if (!task) {
    res.status(404).json({ error: "not found" });
    return;
  }
  const ext = mimeType.split("/")[1]?.replace("jpeg", "jpg") || "png";
  const storedName = `${req.params.id}-${Date.now()}.${ext}`;
  const buf = Buffer.from(data, "base64");
  fs.writeFileSync(path.join(getUploadsDir(), storedName), buf);
  const attachment = addAttachment(req.params.id, storedName, mimeType);
  res.status(201).json(attachment);
  broadcast();
});

app.delete("/api/tasks/:id/attachments/:attId", (req, res) => {
  const ok = deleteAttachment(req.params.id, req.params.attId);
  if (!ok) {
    res.status(404).json({ error: "not found" });
    return;
  }
  res.json({ ok: true });
  broadcast();
});

// Calendar sync
const CALENDAR_FEED_URL = process.env.CALENDAR_FEED_URL || "";

function parseICalEvents(
  icalText: string
): Array<{ uid: string; summary: string; dtstart: string }> {
  const events: Array<{ uid: string; summary: string; dtstart: string }> = [];
  const eventBlocks = icalText.split("BEGIN:VEVENT");
  for (const block of eventBlocks.slice(1)) {
    const endIdx = block.indexOf("END:VEVENT");
    if (endIdx === -1) continue;
    const eventText = block.substring(0, endIdx);
    const uid = eventText.match(/UID:(.+)/)?.[1]?.trim() || "";
    const summary = eventText.match(/SUMMARY:(.+)/)?.[1]?.trim() || "";
    const dtstart = eventText.match(/DTSTART:(.+)/)?.[1]?.trim() || "";
    if (summary) {
      events.push({ uid, summary, dtstart });
    }
  }
  return events;
}

// AI-based classification using OpenAI API
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";

const VALID_CATEGORIES = [
  "bug", "ui-ux", "briefing-ai", "slothcop", "gamification",
  "interaction", "visual", "audio", "pro", "deployment", "security",
] as const;

async function classifyTaskCategory(title: string): Promise<Category> {
  const prompt = `Classify this task into exactly ONE category for a kanban board.

The app is "Snooze" — a task/reminder mobile app with a sloth mascot ("SlothCop" is the mascot character).

Categories:
- bug: Bug fixes, errors, crashes
- ui-ux: UI/UX design, layout, styling, user experience
- briefing-ai: AI features, prompts, LLM integration
- slothcop: SlothCop mascot character, animations, personality
- gamification: Points, streaks, rewards, achievements, levels
- interaction: User interactions, gestures, notifications, haptics
- visual: Graphics, icons, images, themes, colors
- audio: Sound effects, music, audio feedback
- pro: Premium/pro features, subscriptions, monetization
- deployment: DevOps, CI/CD, releases, app store, infrastructure
- security: Auth, encryption, privacy, permissions, vulnerabilities

Task: "${title}"

Reply with ONLY the category name, nothing else.`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: prompt }],
        temperature: 0,
        max_tokens: 20,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) throw new Error(`API ${res.status}`);
    const data = await res.json() as any;
    const text = (data.choices?.[0]?.message?.content || "").trim().toLowerCase().replace(/[^a-z-]/g, "");
    if (VALID_CATEGORIES.includes(text as any)) return text as Category;
  } catch (e: any) {
    console.error("Category classification failed:", e.message);
  }
  return "interaction"; // sensible fallback
}

async function classifyBatch(batch: string[]): Promise<boolean[]> {
  const numbered = batch.map((s, i) => `${i + 1}. ${s}`).join("\n");
  const prompt = `Classify each task as PROJECT (app development, software, design, bugs, features, UI/UX, coding) or PERSONAL (errands, appointments, shopping, health, family, travel, chores, kids, medical, insurance, household).

The app is "Snooze" — a task/reminder mobile app with a sloth mascot.

Tasks:
${numbered}

Reply ONLY with a JSON array of booleans: true = PROJECT, false = PERSONAL.`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: prompt }],
        temperature: 0,
        max_tokens: 1024,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) throw new Error(`API ${res.status}`);

    const data = await res.json() as any;
    const text = data.choices?.[0]?.message?.content || "";
    const match = text.match(/\[[\s\S]*\]/);
    if (match) return JSON.parse(match[0]);
  } catch (e: any) {
    clearTimeout(timeout);
    console.error("Batch classification failed:", e.message);
  }
  return batch.map(() => true); // fallback: treat as project
}

async function classifyEvents(
  summaries: string[]
): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();
  if (summaries.length === 0) return result;

  const BATCH_SIZE = 40;
  const batches: string[][] = [];
  for (let i = 0; i < summaries.length; i += BATCH_SIZE) {
    batches.push(summaries.slice(i, i + BATCH_SIZE));
  }

  // Run batches in parallel
  const batchResults = await Promise.all(batches.map((b) => classifyBatch(b)));

  let idx = 0;
  for (const bools of batchResults) {
    for (const val of bools) {
      if (idx < summaries.length) {
        result.set(summaries[idx], val);
        idx++;
      }
    }
  }

  return result;
}

app.get("/api/calendar/preview", async (_req, res) => {
  try {
    const response = await fetch(CALENDAR_FEED_URL);
    if (!response.ok) {
      res.status(502).json({ error: "Failed to fetch calendar feed" });
      return;
    }
    const icalText = await response.text();
    const events = parseICalEvents(icalText);

    const existingTasks = readTasks();
    const existingTitles = new Set(
      existingTasks.map((t) => t.title.toLowerCase().trim())
    );

    const newEvents = events.filter(
      (e) => !existingTitles.has(e.summary.toLowerCase().trim())
    );

    // Hebrew tasks are always personal
    const hasHebrew = (s: string) => /[\u0590-\u05FF]/.test(s);
    const hebrewEvents = newEvents.filter((e) => hasHebrew(e.summary));
    const nonHebrewEvents = newEvents.filter((e) => !hasHebrew(e.summary));

    // AI classification only on non-Hebrew
    const classifications = await classifyEvents(nonHebrewEvents.map((e) => e.summary));
    const projectEvents = nonHebrewEvents.filter((e) => classifications.get(e.summary) === true);
    const personalEvents = [
      ...hebrewEvents,
      ...nonHebrewEvents.filter((e) => classifications.get(e.summary) !== true),
    ];

    res.json({
      newCount: newEvents.length,
      projectCount: projectEvents.length,
      personalCount: personalEvents.length,
      totalFeed: events.length,
      onBoard: events.length - newEvents.length,
      projectEvents: projectEvents.map((e) => ({ uid: e.uid, summary: e.summary, dtstart: e.dtstart })),
      personalEvents: personalEvents.map((e) => ({ uid: e.uid, summary: e.summary, dtstart: e.dtstart })),
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch calendar" });
  }
});

// Calendar import
app.post("/api/calendar/import", async (req, res) => {
  try {
    const { events, column = "bank", category = "briefing-ai", skipDupes = true, deleteAfterImport = false } = req.body;

    if (!Array.isArray(events) || events.length === 0) {
      res.status(400).json({ error: "No events to import" });
      return;
    }

    const existingTasks = readTasks();
    const existingTitles = new Set(
      existingTasks.map((t) => t.title.toLowerCase().trim())
    );

    let imported = 0;
    let skipped = 0;
    let deleted = 0;
    const importedTitles: string[] = [];
    const skippedTitles: string[] = [];
    const deletedTitles: string[] = [];
    const deleteErrors: string[] = [];

    for (const event of events) {
      const title = (event.summary || "").trim();
      if (!title) continue;

      if (skipDupes && existingTitles.has(title.toLowerCase())) {
        skipped++;
        skippedTitles.push(title);
        continue;
      }

      createTask(title, category as Category, {
        column: column as Column,
        priority: "medium",
      });
      existingTitles.add(title.toLowerCase());
      imported++;
      importedTitles.push(title);

      if (deleteAfterImport && event.uid) {
        const snoozeId = event.uid.replace(/@snooze-app$/, "");
        try {
          await deleteSnoozeTask(snoozeId);
          deleted++;
          deletedTitles.push(title);
        } catch (e: any) {
          deleteErrors.push(`${title}: ${e.message}`);
        }
      }
    }

    broadcast();
    res.json({ imported, skipped, deleted, importedTitles, skippedTitles, deletedTitles, deleteErrors });
  } catch (err) {
    res.status(500).json({ error: "Import failed" });
  }
});

// WebSocket
const httpServer = createServer(app);
const wss = new WebSocketServer({ server: httpServer });

function broadcast() {
  const data = JSON.stringify({ type: "update", tasks: readTasks() });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
}

// Watch tasks.json for external changes (MCP, manual edits)
watchTasks(broadcast);

wss.on("connection", (ws) => {
  ws.send(JSON.stringify({ type: "update", tasks: readTasks() }));
});

httpServer.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `\n❌ Port ${PORT} is already in use.\n` +
        `   Another instance of CLAUDE COCKPIT may be running.\n` +
        `   To fix this, either:\n` +
        `     • Stop the other process: lsof -ti:${PORT} | xargs kill\n` +
        `     • Or use a different port\n`
    );
  } else {
    console.error(`\n❌ Server error: ${err.message}\n`);
  }
  process.exit(1);
});

httpServer.listen(PORT, () => {
  console.log(`CLAUDE COCKPIT web UI: http://localhost:${PORT}`);
  console.log("WebSocket active for live updates");
});
