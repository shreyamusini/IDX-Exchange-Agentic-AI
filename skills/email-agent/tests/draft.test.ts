import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { DRAFT_TTL_MS, cancelDraft, isExpired, listDrafts, loadDraft, markSent, saveDraft } from "../scripts/draft.ts";
import { SAMPLE, ageDraft, useTempDrafts } from "./helpers.ts";

let cleanup: () => void;
beforeEach(() => { cleanup = useTempDrafts(); });
afterEach(() => cleanup());

test("saveDraft stores a pending draft with an 8-character id", () => {
    const d = saveDraft({ userId: "u1", ...SAMPLE });
    assert.match(d.id, /^[a-f0-9]{8}$/);
    assert.equal(d.status, "pending_approval");
    assert.equal(d.sentAt, undefined);
    assert.ok(existsSync(path.join(process.env.EMAIL_DRAFTS_DIR!, `${d.id}.json`)));
});

test("loadDraft reads back the same draft", () => {
    const d = saveDraft({ userId: "u1", ...SAMPLE });
    assert.deepEqual(loadDraft(d.id), d);
});

test("loadDraft returns null for unknown or invalid ids", () => {
    assert.equal(loadDraft("deadbeef"), null);
    assert.equal(loadDraft(""), null);
    assert.equal(loadDraft("ABCDEF12"), null);
});

test("loadDraft refuses ids that try to leave the drafts folder", () => {
    for (const id of ["../../.env", "../draft", "/etc/passwd", "a3f9c2e1/../../x"]) {
        assert.equal(loadDraft(id), null, id);
    }
});

test("listDrafts returns only this user's pending drafts, newest first", async () => {
    const a = saveDraft({ userId: "u1", ...SAMPLE, subject: "first" });
    await new Promise((r) => setTimeout(r, 5));
    const b = saveDraft({ userId: "u1", ...SAMPLE, subject: "second" });
    saveDraft({ userId: "someone-else", ...SAMPLE });
    const sent = saveDraft({ userId: "u1", ...SAMPLE });
    markSent(sent);
    const cancelled = saveDraft({ userId: "u1", ...SAMPLE });
    cancelDraft(cancelled);

    assert.deepEqual(listDrafts("u1").map((d) => d.id), [b.id, a.id]);
});

test("listDrafts leaves out expired drafts", () => {
    const d = saveDraft({ userId: "u1", ...SAMPLE });
    ageDraft(d.id, DRAFT_TTL_MS + 1000);
    assert.deepEqual(listDrafts("u1"), []);
});

test("listDrafts is empty when the drafts folder doesn't exist yet", () => {
    process.env.EMAIL_DRAFTS_DIR = path.join(process.env.EMAIL_DRAFTS_DIR!, "missing");
    assert.deepEqual(listDrafts("u1"), []);
});

test("isExpired is false before 24 hours and true after", () => {
    const d = saveDraft({ userId: "u1", ...SAMPLE });
    assert.equal(isExpired(d, d.createdAt + DRAFT_TTL_MS - 1), false);
    assert.equal(isExpired(d, d.createdAt + DRAFT_TTL_MS + 1), true);
});

test("markSent saves status 'sent' with a sentAt time", () => {
    const d = saveDraft({ userId: "u1", ...SAMPLE });
    const s = markSent(d);
    assert.equal(s.status, "sent");
    assert.equal(typeof s.sentAt, "number");
    assert.equal(loadDraft(d.id)?.status, "sent");
});

test("cancelDraft saves status 'cancelled'", () => {
    const d = saveDraft({ userId: "u1", ...SAMPLE });
    cancelDraft(d);
    assert.equal(loadDraft(d.id)?.status, "cancelled");
    assert.equal(loadDraft(d.id)?.sentAt, undefined);
});
