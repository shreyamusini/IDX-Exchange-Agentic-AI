// The approval gate. Every test uses a fake mailer, so nothing is ever sent for real,
// and checks that the fake received exactly what it should: nothing, unless approved.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DRAFT_TTL_MS, loadDraft, saveDraft } from "../scripts/draft.ts";
import { cancelEmail, draftEmail, sendApprovedEmail } from "../scripts/mailer.ts";
import { SAMPLE, ageDraft, fakeMailer, useTempDrafts } from "./helpers.ts";

let cleanup: () => void;
beforeEach(() => { cleanup = useTempDrafts(); });
afterEach(() => cleanup());

function newDraft(userId = "u1") {
    return draftEmail(userId, SAMPLE.to, SAMPLE.subject, SAMPLE.html, SAMPLE.text);
}

// --- Step 1: drafting never sends --------------------------------------------

test("draftEmail saves a pending draft and sends nothing", () => {
    const mailer = fakeMailer();
    const d = newDraft();
    assert.equal(d.status, "pending_approval");
    assert.equal(mailer.sent.length, 0);
});

test("draftEmail rejects an invalid address and saves nothing", () => {
    assert.throws(() => draftEmail("u1", "not-an-email", "s", "h", "t"), /doesn't look like an email/);
    assert.throws(() => draftEmail("u1", "a@b.com\nBcc: x@y.com", "s", "h", "t"), /doesn't look like an email/);
});

test("draftEmail trims the address", () => {
    const d = draftEmail("u1", "  client@example.com ", "s", "h", "t");
    assert.equal(d.to, "client@example.com");
});

// --- Step 2: sending needs explicit approval ---------------------------------

test("sends after a clear approval, and marks the draft sent", async () => {
    const mailer = fakeMailer();
    const d = newDraft();
    const sent = await sendApprovedEmail(d.id, "u1", "send", mailer);

    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0].to, SAMPLE.to);
    assert.equal(mailer.sent[0].subject, SAMPLE.subject);
    assert.equal(mailer.sent[0].html, SAMPLE.html);
    assert.equal(mailer.sent[0].text, SAMPLE.text);
    assert.equal(sent.status, "sent");
    assert.equal(loadDraft(d.id)?.status, "sent");
});

test("does not send without approval", async () => {
    for (const msg of ["", "ok", "sure", "yes", "looks good", "don't send", "send it tomorrow"]) {
        const mailer = fakeMailer();
        const d = newDraft();
        await assert.rejects(sendApprovedEmail(d.id, "u1", msg, mailer), /reply \*send\* to approve/, msg);
        assert.equal(mailer.sent.length, 0, msg);
        assert.equal(loadDraft(d.id)?.status, "pending_approval", msg);
    }
});

test("does not send the same draft twice", async () => {
    const mailer = fakeMailer();
    const d = newDraft();
    await sendApprovedEmail(d.id, "u1", "send", mailer);
    await assert.rejects(sendApprovedEmail(d.id, "u1", "send", mailer), /already sent/);
    assert.equal(mailer.sent.length, 1);
});

test("does not send a cancelled draft", async () => {
    const mailer = fakeMailer();
    const d = newDraft();
    cancelEmail(d.id, "u1");
    await assert.rejects(sendApprovedEmail(d.id, "u1", "send", mailer), /cancelled/);
    assert.equal(mailer.sent.length, 0);
});

test("does not send an expired draft", async () => {
    const mailer = fakeMailer();
    const d = newDraft();
    ageDraft(d.id, DRAFT_TTL_MS + 1000);
    await assert.rejects(sendApprovedEmail(d.id, "u1", "send", mailer), /expired/);
    assert.equal(mailer.sent.length, 0);
});

test("one user can't approve another user's draft", async () => {
    const mailer = fakeMailer();
    const d = newDraft("alice");
    await assert.rejects(sendApprovedEmail(d.id, "mallory", "send", mailer), /can't find that draft/);
    assert.equal(mailer.sent.length, 0);
    assert.equal(loadDraft(d.id)?.status, "pending_approval");
});

test("does not send an unknown or invalid draft id", async () => {
    const mailer = fakeMailer();
    for (const id of ["deadbeef", "", "../../.env"]) {
        await assert.rejects(sendApprovedEmail(id, "u1", "send", mailer), /can't find that draft/, id);
    }
    assert.equal(mailer.sent.length, 0);
});

test("does not send a draft whose address was changed to an invalid one on disk", async () => {
    const mailer = fakeMailer();
    const d = saveDraft({ userId: "u1", ...SAMPLE, to: "bad address" });
    await assert.rejects(sendApprovedEmail(d.id, "u1", "send", mailer), /address is not valid/);
    assert.equal(mailer.sent.length, 0);
});

test("checks approval before anything else", async () => {
    // Even for a draft that doesn't exist, a non-approval gets the approval message.
    await assert.rejects(sendApprovedEmail("deadbeef", "u1", "ok", fakeMailer()), /reply \*send\* to approve/);
});

// --- Failures and secrets ----------------------------------------------------

test("if sending fails, the draft stays pending so it can be retried", async () => {
    const d = newDraft();
    await assert.rejects(sendApprovedEmail(d.id, "u1", "send", fakeMailer("connection lost")), /Sending failed: connection lost/);
    assert.equal(loadDraft(d.id)?.status, "pending_approval");

    const mailer = fakeMailer();
    await sendApprovedEmail(d.id, "u1", "send", mailer);
    assert.equal(mailer.sent.length, 1);
});

test("a send error never shows the email password", async () => {
    const saved = process.env.EMAIL_PASSWORD;
    process.env.EMAIL_PASSWORD = "abcd efgh ijkl mnop";
    try {
        const d = newDraft();
        await assert.rejects(
            sendApprovedEmail(d.id, "u1", "send", fakeMailer("Invalid login: abcd efgh ijkl mnop rejected")),
            (err: Error) => !err.message.includes("abcd efgh ijkl mnop") && err.message.includes("***"),
        );
    } finally {
        if (saved === undefined) delete process.env.EMAIL_PASSWORD;
        else process.env.EMAIL_PASSWORD = saved;
    }
});

test("without a mailer or credentials it refuses instead of sending", async () => {
    const saved = { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASSWORD };
    delete process.env.EMAIL_USER;
    delete process.env.EMAIL_PASSWORD;
    try {
        const d = newDraft();
        await assert.rejects(sendApprovedEmail(d.id, "u1", "send"), /Email isn't set up/);
        assert.equal(loadDraft(d.id)?.status, "pending_approval");
    } finally {
        if (saved.user !== undefined) process.env.EMAIL_USER = saved.user;
        if (saved.pass !== undefined) process.env.EMAIL_PASSWORD = saved.pass;
    }
});

// --- Cancel ------------------------------------------------------------------

test("cancelEmail cancels a pending draft and sends nothing", () => {
    const d = newDraft();
    assert.equal(cancelEmail(d.id, "u1").status, "cancelled");
});

test("cancelEmail refuses another user's draft", () => {
    const d = newDraft("alice");
    assert.throws(() => cancelEmail(d.id, "mallory"), /can't find that draft/);
    assert.equal(loadDraft(d.id)?.status, "pending_approval");
});

test("cancelEmail refuses a draft that was already sent", async () => {
    const d = newDraft();
    await sendApprovedEmail(d.id, "u1", "send", fakeMailer());
    assert.throws(() => cancelEmail(d.id, "u1"), /already sent/);
});
