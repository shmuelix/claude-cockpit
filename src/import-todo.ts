import fs from "fs";
import path from "path";
import crypto from "crypto";
import { Task, Category, Column, Priority } from "./types.js";

const TODO_PATH = process.argv[2] || "./TODO.md";
const TASKS_FILE = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
  "tasks.json"
);

const SECTION_MAP: Record<string, Category> = {
  "BUGS": "bug",
  "UI/UX IMPROVEMENTS": "ui-ux",
  "FEATURES — Briefing & AI": "briefing-ai",
  "FEATURES — SlothCop / Focus Blocker": "slothcop",
  "FEATURES — Gamification & Coins": "gamification",
  "FEATURES — UI & Interaction": "interaction",
  "FEATURES — Visual & Branding": "visual",
  "FEATURES — Audio": "audio",
  "PRO & MONETIZATION": "pro",
  "DEPLOYMENT & MONITORING": "deployment",
};

function genId(): string {
  return crypto.randomBytes(4).toString("hex");
}

function inferPriority(title: string, category: Category, subsection: string): Priority {
  if (category === "bug" && subsection.toLowerCase().includes("performance")) return "critical";
  if (category === "bug") return "high";
  if (category === "pro") return "high";
  if (category === "deployment" && title.toLowerCase().includes("launch")) return "high";
  if (title.toLowerCase().includes("fix")) return "high";
  return "medium";
}

function parseTodoMd(content: string): Task[] {
  const tasks: Task[] = [];
  const lines = content.split("\n");
  let currentCategory: Category = "bug";
  let currentSubsection = "";

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Match ## sections
    const sectionMatch = line.match(/^## (.+)/);
    if (sectionMatch) {
      const sectionName = sectionMatch[1].trim();
      for (const [key, cat] of Object.entries(SECTION_MAP)) {
        if (sectionName.includes(key)) {
          currentCategory = cat;
          currentSubsection = "";
          break;
        }
      }
      i++;
      continue;
    }

    // Match ### subsections
    const subMatch = line.match(/^### (.+)/);
    if (subMatch) {
      currentSubsection = subMatch[1].trim();
      i++;
      continue;
    }

    // Match task lines: - [ ] or - [x]
    const taskMatch = line.match(/^- \[([ x])\] (?:~~)?\*\*(.+?)\*\*(?:~~)?\s*(?:\((.+?)\))?/);
    if (taskMatch) {
      const done = taskMatch[1] === "x";
      const title = taskMatch[2].trim();
      const column: Column = done ? "done" : "todo";

      // Collect description lines (indented lines following the task)
      const descLines: string[] = [];
      i++;
      while (i < lines.length && lines[i].match(/^\s{2,}/) && !lines[i].match(/^- \[/)) {
        descLines.push(lines[i].trim());
        i++;
      }

      // Skip "ALREADY DONE" description lines for done tasks
      const description = descLines
        .filter((l) => !l.startsWith("—") || !l.includes("ALREADY DONE"))
        .join("\n")
        .trim();

      const now = new Date().toISOString();
      tasks.push({
        id: genId(),
        title,
        description,
        column,
        category: currentCategory,
        priority: inferPriority(title, currentCategory, currentSubsection),
        createdAt: now,
        updatedAt: now,
      });
      continue;
    }

    i++;
  }

  return tasks;
}

function main() {
  if (!fs.existsSync(TODO_PATH)) {
    console.error(`TODO.md not found at ${TODO_PATH}`);
    process.exit(1);
  }

  const content = fs.readFileSync(TODO_PATH, "utf-8");
  const tasks = parseTodoMd(content);

  const byColumn = { todo: 0, in_progress: 0, testing: 0, done: 0 };
  for (const t of tasks) byColumn[t.column]++;

  fs.writeFileSync(TASKS_FILE, JSON.stringify({ tasks }, null, 2), "utf-8");

  console.log(`Imported ${tasks.length} tasks from TODO.md`);
  console.log(`  TODO: ${byColumn.todo}`);
  console.log(`  DONE: ${byColumn.done}`);
  console.log(`  Categories: ${[...new Set(tasks.map((t) => t.category))].join(", ")}`);
  console.log(`Saved to ${TASKS_FILE}`);
}

main();
