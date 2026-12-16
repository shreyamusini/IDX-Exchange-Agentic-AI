// The /new hook in hooks/reset-skill-sessions: clears one sender's saved sessions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import handler, { clearSkillSessions, digits, GREETING } from "../hooks/reset-skill-sessions/handler.ts";

function workspace(): string {
  const ws = mkdtempSync(path.join(tmpdir(), "reset-hook-"));
  for (const dir of ["orchestrator/sessions", "mls-integration/sessions"]) {
    const folder = path.join(ws, "skills", dir);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "_14086368735.json"), "{}");   // the sender
    writeFileSync(path.join(folder, "_15551234567.json"), "{}");   // someone else
  }
  return ws;
}

const files = (ws: string, dir: string) => readdirSync(path.join(ws, "skills", dir, "sessions")).sort();

test("digits keeps only the numbers", () => {
  assert.equal(digits("+1 (408) 636-8735"), "14086368735");
  assert.equal(digits("14086368735@s.whatsapp.net"), "14086368735");
  assert.equal(digits(undefined), "");
});

test("/new removes only that sender's sessions, in both skills", () => {
  const ws = workspace();
  try {
    handler({ type: "command", action: "new", context: { senderId: "+14086368735", workspaceDir: ws } });
    assert.deepEqual(files(ws, "orchestrator"), ["_15551234567.json"]);
    assert.deepEqual(files(ws, "mls-integration"), ["_15551234567.json"]);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("/reset works too, and a WhatsApp JID matches the same files", () => {
  const ws = workspace();
  try {
    handler({ type: "command", action: "reset", context: { senderId: "14086368735@s.whatsapp.net", workspaceDir: ws } });
    assert.deepEqual(files(ws, "orchestrator"), ["_15551234567.json"]);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("other events and missing details change nothing", () => {
  const ws = workspace();
  try {
    handler({ type: "command", action: "stop", context: { senderId: "+14086368735", workspaceDir: ws } });
    handler({ type: "command", action: "new", context: { workspaceDir: ws } });             // no sender
    handler({ type: "command", action: "new", context: { senderId: "+14086368735" } });    // no workspace
    assert.equal(clearSkillSessions("gateway-owner", path.join(ws, "skills")), 0);          // no number to match
    assert.equal(files(ws, "orchestrator").length, 2);
    assert.equal(files(ws, "mls-integration").length, 2);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("a missing sessions folder is fine", () => {
  const ws = mkdtempSync(path.join(tmpdir(), "reset-hook-"));
  try {
    assert.equal(clearSkillSessions("+14086368735", path.join(ws, "skills")), 0);
    assert.equal(existsSync(path.join(ws, "skills")), false);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("/new and /reset reply with the greeting", () => {
  for (const action of ["new", "reset"]) {
    const messages: string[] = [];
    handler({ type: "command", action, context: { senderId: "+14086368735" }, messages });
    assert.deepEqual(messages, [GREETING]);
  }
  assert.match(GREETING, /market/);
  assert.match(GREETING, /search for homes/);
});

test("other events don't send the greeting", () => {
  const messages: string[] = [];
  handler({ type: "command", action: "stop", context: { senderId: "+14086368735" }, messages });
  handler({ type: "session", action: "auto-reset", messages });
  assert.deepEqual(messages, []);
});
