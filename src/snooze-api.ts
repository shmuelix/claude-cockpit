import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

interface SnoozeConfig {
  userId: string;
  apiKey: string;
  baseUrl: string;
}

let cachedConfig: SnoozeConfig | null = null;

function loadConfig(): SnoozeConfig {
  if (cachedConfig) return cachedConfig;
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const configPath = join(__dirname, "..", "snooze-config.json");
  const raw = readFileSync(configPath, "utf-8");
  cachedConfig = JSON.parse(raw) as SnoozeConfig;
  return cachedConfig;
}

function authHeader(): string {
  const config = loadConfig();
  return `Bearer ${config.userId}:${config.apiKey}`;
}

function baseUrl(): string {
  return loadConfig().baseUrl;
}

export interface SnoozeTask {
  id: string;
  text: string;
  notes: string;
  completed: boolean;
  snoozesRemaining: number;
  snoozedUntil: number | null;
  createdAt: number;
  dueDate?: number;
  isUrgent?: boolean;
  tag?: string;
}

export async function listSnoozeTasks(completed?: boolean): Promise<SnoozeTask[]> {
  const url = new URL(baseUrl());
  if (completed) url.searchParams.set("completed", "true");
  const res = await fetch(url.toString(), {
    method: "GET",
    headers: { Authorization: authHeader() },
  });
  if (!res.ok) throw new Error(`listSnoozeTasks failed: ${res.status} ${await res.text()}`);
  return res.json();
}

export async function createSnoozeTask(
  text: string,
  opts?: { notes?: string; tag?: string; dueDate?: number; snoozedUntil?: number }
): Promise<SnoozeTask> {
  const res = await fetch(baseUrl(), {
    method: "POST",
    headers: { Authorization: authHeader(), "Content-Type": "application/json" },
    body: JSON.stringify({ text, ...opts }),
  });
  if (!res.ok) throw new Error(`createSnoozeTask failed: ${res.status} ${await res.text()}`);
  return res.json();
}

export async function updateSnoozeTask(
  id: string,
  updates: Partial<Pick<SnoozeTask, "text" | "notes" | "tag" | "dueDate" | "completed" | "isUrgent">>
): Promise<SnoozeTask> {
  const url = `${baseUrl()}?id=${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: { Authorization: authHeader(), "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!res.ok) throw new Error(`updateSnoozeTask failed: ${res.status} ${await res.text()}`);
  return res.json();
}

export async function deleteSnoozeTask(id: string): Promise<void> {
  const url = `${baseUrl()}?id=${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: authHeader() },
  });
  if (!res.ok) throw new Error(`deleteSnoozeTask failed: ${res.status} ${await res.text()}`);
}
