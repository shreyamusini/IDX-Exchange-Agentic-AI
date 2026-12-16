// OpenClaw hook: runs in the gateway when a user sends /new or /reset.
// Clears that user's saved search in the skills, so the new conversation starts fresh,
// and greets them. OpenClaw sends what's in event.messages as the reply to /new
// (in place of its own "New session started").
import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

// Folders (inside the agent's skills folder) where skills save per-user sessions
export const SESSION_DIRS = ["orchestrator/sessions", "mls-integration/sessions"];

export const GREETING =
  "Hi! Let's answer your real estate needs. You can ask about the market in a specific community, " +
  "search for homes by price, beds, or city, or describe the kind of home you want.";

interface HookEvent {
  type: string;
  action: string;
  context?: { senderId?: string; workspaceDir?: string };
  messages?: string[];
}

// The agent passes the sender as "+14086368735" and the skills save it as "_14086368735.json",
// while OpenClaw may give it as "+14086368735" or "14086368735@s.whatsapp.net".
// Comparing only the digits matches all of these.
export function digits(id: unknown): string {
  return String(id ?? "").replace(/\D/g, "");
}

// Removes the sender's session files. Returns how many were removed.
export function clearSkillSessions(senderId: unknown, skillsDir: string): number {
  const sender = digits(senderId);
  if (sender.length < 7) return 0;   // no phone number to match: don't guess
  let removed = 0;
  for (const dir of SESSION_DIRS) {
    const folder = path.join(skillsDir, dir);
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder)) {
      if (name.endsWith(".json") && digits(name.slice(0, -5)) === sender) {
        rmSync(path.join(folder, name), { force: true });
        removed++;
      }
    }
  }
  return removed;
}

export default function handler(event: HookEvent): void {
  if (event.type !== "command" || !["new", "reset"].includes(event.action)) return;
  event.messages?.push(GREETING);
  const workspace = event.context?.workspaceDir;
  if (!workspace) return;
  try {
    const removed = clearSkillSessions(event.context?.senderId, path.join(workspace, "skills"));
    console.log(`[reset-skill-sessions] cleared ${removed} saved session file(s)`);   // no phone numbers in logs
  } catch (err) {
    // Never break /new because of this
    console.error(`[reset-skill-sessions] couldn't clear sessions: ${(err as Error).message}`);
  }
}
