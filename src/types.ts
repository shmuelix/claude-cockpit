export type Column = "archive" | "bank" | "todo" | "in_progress" | "testing" | "done";
export type Category =
  | "bug"
  | "ui-ux"
  | "briefing-ai"
  | "slothcop"
  | "gamification"
  | "interaction"
  | "visual"
  | "audio"
  | "pro"
  | "deployment"
  | "security";
export type Priority = "low" | "medium" | "high" | "critical";

export interface Note {
  id: string;
  text: string;
  createdAt: string;
}

export interface Attachment {
  id: string;
  filename: string;
  mimeType: string;
  createdAt: string;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  column: Column;
  category: Category;
  priority: Priority;
  claimedBy?: string;
  notes?: Note[];
  attachments?: Attachment[];
  createdAt: string;
  updatedAt: string;
}

export interface TaskStore {
  tasks: Task[];
}
